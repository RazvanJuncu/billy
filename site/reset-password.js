/* Dedicated email recovery. Never adopt a pre-existing browser session. */
(()=>{
  "use strict";
  const $=id=>document.getElementById(id);
  const fragment=new URLSearchParams(location.hash.slice(1));
  let token=fragment.get("type")==="recovery"?fragment.get("token_hash"):null;
  // Remove the token from the visible URL immediately; never persist it.
  if(location.hash)history.replaceState(null,"",location.pathname);
  const config=window.BILLY_AUTH_CONFIG||{};
  const form=$("resetForm"),submit=$("resetSubmit");
  function status(message,error=false){
    $("resetStatus").textContent=message;
    $("resetStatus").classList.toggle("is-error",error);
  }
  if(!token||!config.url||!config.publishableKey||!window.supabase?.createClient){
    status("Open a fresh password reset email to continue.",true);return;
  }
  const client=window.supabase.createClient(config.url,config.publishableKey,{
    auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false,storageKey:"billy-isolated-recovery"}
  });
  let verified=false,busy=false;
  form.hidden=false;
  form.addEventListener("submit",async event=>{
    event.preventDefault();
    if(busy)return;
    const password=$("resetNew").value;
    if(password.length<8||password!==$("resetConfirm").value){
      status("Enter matching passwords of at least 8 characters.",true);return;
    }
    busy=true;submit.disabled=true;status("Updating password…");
    try{
      if(!verified){
        const {data,error}=await client.auth.verifyOtp({token_hash:token,type:"recovery"});
        if(error||!data?.session?.access_token){
          status("This reset link is invalid or expired. Request a fresh reset email.",true);
          form.hidden=true;return;
        }
        token=null;verified=true;
      }
      const {error}=await client.auth.updateUser({password});
      if(error)throw error;
      $("resetNew").value="";$("resetConfirm").value="";
      form.hidden=true;
      $("resetHeading").textContent="Password updated.";
      status("Your new password is ready. Return to login and sign in.");
      try{await client.auth.signOut({scope:"local"});}catch{}
    }catch(error){status(error?.message||"Unable to update password. Try again.",true);}
    finally{busy=false;submit.disabled=false;}
  });
})();