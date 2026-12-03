/* Run only in Pages deployment, after source validation. */
const fs=require("node:fs");
const path=require("node:path");
function stampRelease(dir,sha){
  if(!/^[a-f0-9]{40}$/.test(sha||""))throw Error("Invalid release commit");
  const htmlPath=path.join(dir,"index.html"),swPath=path.join(dir,"sw.js");
  const html=fs.readFileSync(htmlPath,"utf8"),sw=fs.readFileSync(swPath,"utf8");
  const cache=sw.match(/const CACHE = "(billydpi-orbit-v(\d+)[^"]*)";/);
  const marker='<meta name="billy-release" content="development">';
  if(!cache||html.split(marker).length!==2)throw Error("Missing release markers");
  const build=cache[2]+":"+sha;
  // Version 67 is the minimum health API supporting deployment_version.
  // This is a compatibility floor, not a claim about the latest backend release.
  fs.writeFileSync(path.join(dir,"release.json"),JSON.stringify({build,minimum_vision:67})+"\n");
  fs.writeFileSync(htmlPath,html.replace(marker,'<meta name="billy-release" content="'+build+'">'));
  fs.writeFileSync(swPath,sw.replace(cache[0],'const CACHE = "'+cache[1]+'-'+sha+'";'));
  return build;
}
if(require.main===module)console.log("Published build "+stampRelease(path.join(__dirname,"../site"),process.argv[2]));
module.exports={stampRelease};
