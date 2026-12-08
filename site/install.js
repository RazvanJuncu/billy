/* Billy installation: same app on desktop and phone; QR contains no secrets.
   The matrix is a pre-generated, error-corrected QR for PUBLIC_INSTALL_URL.
   It must be regenerated whenever the public installation URL changes. */
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const PUBLIC_INSTALL_URL = "https://billy-dpi.pages.dev/install.html";
  // Old installation bookmarks must guide users to the new PWA origin.
  if(location.origin==="https://razvanjuncu.github.io"){
    location.replace(PUBLIC_INSTALL_URL);return;
  }
  const QR_ROWS = [
    "1fc7e27f",
    "104f3141",
    "1744295d",
    "1745425d",
    "1749ac5d",
    "1059ae41",
    "1fd5557f",
    "00022b00",
    "12dff0a0",
    "19081949",
    "0657825e",
    "173bb336",
    "114db94b",
    "11b98b80",
    "07c248bf",
    "1e24ae1a",
    "067eca82",
    "028954e9",
    "10c499f3",
    "0699abf3",
    "16f347f4",
    "00149317",
    "1fc6d952",
    "1056871e",
    "174749f0",
    "1757427e",
    "174d9d9d",
    "10411fb2",
    "1fd6291a"
  ];
  let deferredInstallPrompt = null;
  let currentPlatform = null;

  function makeQR() {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const size=QR_ROWS.length;
    svg.setAttribute("viewBox",`0 0 ${size+8} ${size+8}`);
    svg.setAttribute("aria-hidden","true");
    svg.setAttribute("shape-rendering","crispEdges");
    for (let y = 0; y < QR_ROWS.length; y++) {
      const bits = BigInt("0x" + QR_ROWS[y]).toString(2).padStart(size,"0");
      for (let x = 0; x < bits.length; x++) {
        if (bits[x] !== "1") continue;
        const rect = document.createElementNS("http://www.w3.org/2000/svg","rect");
        rect.setAttribute("x",String(x + 4));
        rect.setAttribute("y",String(y + 4));
        rect.setAttribute("width","1");
        rect.setAttribute("height","1");
        rect.setAttribute("fill","#050607");
        svg.appendChild(rect);
      }
    }
    $("qrCode").replaceChildren(svg);
  }

  function detectPlatform() {
    const ua = navigator.userAgent || "";
    const platform = navigator.userAgentData?.platform || navigator.platform || "";
    if (/iphone|ipad|ipod/i.test(ua) || (platform === "MacIntel" && navigator.maxTouchPoints > 1)) return "ios";
    if (/huawei|honor|harmonyos|emui/i.test(ua)) return "huawei";
    if (/android/i.test(ua)) return "android";
    if (/win|mac|linux|x11|cros/i.test(platform + " " + ua)) return "desktop";
    return "desktop";
  }

  const guides = {
    ios: {
      label:"iPhone / iPad detected",
      title:"Add Billy to iPhone or iPad",
      subtitle:"Use Safari to add the same Billy to your Home Screen.",
      help:"On iOS, use the Safari Share menu. If Add to Home Screen is missing, check the additional Share actions.",
      steps:[
        "Open this guide in Safari. If you are in another app's browser, use Open in Safari first.",
        "Tap Open Billy below so Safari shows the Billy homepage.",
        "Tap Share, then Add to Home Screen. Enable Open as Web App if offered.",
        "Tap Add. Launch Billy from your Home Screen, sign in, and use Upload New."
      ]
    },
    android: {
      label:"Android / Samsung detected",
      title:"Install Billy on Android",
      subtitle:"Chrome or Samsung Internet recommended.",
      help:"If a direct install option does not appear here, open the Billy homepage and add it from your browser menu.",
      steps:[
        "Open this page in Chrome or Samsung Internet.",
        "If Install Billy is shown below, tap it and confirm.",
        "Otherwise tap Open Billy, open the browser menu and choose Install app or Add to Home screen.",
        "Launch Billy from your Home Screen and sign in once."
      ]
    },
    huawei: {
      label:"Huawei detected",
      title:"Add Billy on Huawei",
      subtitle:"Huawei Browser can create a Home Screen shortcut.",
      help:"Depending on your Huawei browser version, you may get a shortcut instead of a standalone web app.",
      steps:[
        "Open this guide in Huawei Browser.",
        "Tap Open Billy to open the main Billy homepage.",
        "Use the browser menu to choose Add to Home screen (wording may vary).",
        "Open the Billy icon on your Home Screen. Sign in to your approved team."
      ]
    },
    desktop: {label:"Desktop detected"}
  };

  function presentPlatform(selected) {
    currentPlatform = selected;
    const guide = guides[selected] || guides.desktop;
    $("detectedLabel").textContent = guide.label;
    $("desktopGuide").hidden = selected !== "desktop";
    $("mobileGuide").hidden = selected === "desktop";
    if (selected === "desktop") return;

    $("deviceTitle").textContent = guide.title;
    $("deviceSubtitle").textContent = guide.subtitle;
    $("deviceIcon").textContent = selected === "ios" ? "◉" : "▣";
    const steps = $("steps");
    steps.replaceChildren();
    for (const line of guide.steps) {
      const li = document.createElement("li");
      li.textContent = line;
      steps.appendChild(li);
    }
    $("installHelp").textContent = guide.help;
    $("installButton").hidden = !deferredInstallPrompt;
  }

  window.addEventListener("beforeinstallprompt",event=>{
    event.preventDefault();
    deferredInstallPrompt = event;
    if(currentPlatform && currentPlatform !== "desktop"){
      $("installButton").hidden=false;
    }
  });

  window.addEventListener("appinstalled",()=>{
    deferredInstallPrompt = null;
    $("installButton").hidden=true;
    $("feedback").textContent="Billy installed. Open it from your Home Screen.";
  });

  $("installButton").addEventListener("click",async()=>{
    const prompt = deferredInstallPrompt;
    if (!prompt) return;
    deferredInstallPrompt = null;
    $("installButton").hidden=true;
    try {
      await prompt.prompt();
      const choice=await prompt.userChoice;
      $("feedback").textContent = choice.outcome === "accepted"
        ? "Installation confirmed. Find Billy on your device."
        : "Installation canceled. You can still follow the browser instructions above.";
    } catch {
      $("feedback").textContent = "The install prompt could not open. Follow the browser instructions above.";
    }
  });

  $("copyLink").addEventListener("click",async()=>{
    try{
      await navigator.clipboard.writeText(PUBLIC_INSTALL_URL);
      $("feedback").textContent="Installation link copied.";
    }catch{
      $("feedback").textContent="Copy the public link shown above, or scan the QR code.";
    }
  });

  $("platformChoice").addEventListener("change",event=>{
    presentPlatform(event.target.value==="auto" ? detectPlatform() : event.target.value);
  });

  $("qrTarget").href=PUBLIC_INSTALL_URL;
  $("qrTarget").textContent=new URL(PUBLIC_INSTALL_URL).host+"/install.html";
  makeQR();
  presentPlatform(detectPlatform());

  // iOS can pin the install guide itself. Always launch the main Billy app instead.
  if (window.matchMedia("(display-mode: standalone)").matches ||
      window.navigator.standalone === true) {
    location.replace("./");
  }
})();
