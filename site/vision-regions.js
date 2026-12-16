/* Billy Vision: evidence overlays are AI-estimated, never proof of correctness.
   Feedback scores are historical agreement only once a team has >=20 reviews. */
(() => {
  "use strict";
  const PDFJS_URL = "https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/pdf.mjs";
  const PDFJS_WORKER = "https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/pdf.worker.min.mjs";
  let pdfPromise = null;
  let teardown = null;

  function element(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function loadPdfjs() {
    if (pdfPromise) return pdfPromise;
    // Modern PDF.js ESM build includes security fixes missing in the legacy v3.
    pdfPromise = import(PDFJS_URL).then(lib => {
      lib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
      return lib;
    }).catch(error => {
      pdfPromise = null;
      throw Error("Secure PDF preview unavailable: " + (error.message || "network error"));
    });
    return pdfPromise;
  }

  const readable = path => path.replace(/\[([0-9]+)\]/g, (_, n) => " #" + (Number(n) + 1))
    .replace(/[_.]/g, " ").replace(/\b\w/g, value => value.toUpperCase());

  const qualityLabels = Object.freeze({
    clear:"Clear strokes", slight_uncertainty:"Some uncertainty",
    ambiguous:"Ambiguous reading", unreadable:"Needs verification",
    unassessed:"Not assessed"
  });
  const qualityFor = region =>
    Object.hasOwn(qualityLabels,region?.visual_clarity) ? region.visual_clarity : "unassessed";
  const qualityDetail = region => {
    const parts = [qualityLabels[qualityFor(region)]];
    if (region.visual_reason) parts.push(String(region.visual_reason).slice(0,240));
    if (Array.isArray(region.alternate_readings) && region.alternate_readings.length)
      parts.push("Alternatives: " + region.alternate_readings.slice(0,3).join(" / "));
    return parts.join(" · ");
  };

  const safeRegion = item => {
    if (!item || typeof item.field_path !== "string" || !Array.isArray(item.box_2d) ||
        item.box_2d.length !== 4 || !Number.isInteger(item.page) ||
        item.page < 1 || item.page > 30) return false;
    const [y1, x1, y2, x2] = item.box_2d;
    return [y1,x1,y2,x2].every(n => Number.isInteger(n) && n >= 0 && n <= 1000) &&
      y2 > y1 && x2 > x1;
  };

  // A single clockwise quarter-turn convention for full pages and evidence crops.
  // Never rewrite stored source coordinates or original file bytes.
  const normalizeRotation=value=>[0,90,180,270].includes(value)?value:0;
  let activeRotationFor=()=>0;
  function rotateBox(box,rotation){
    const [y1,x1,y2,x2]=box;
    switch(normalizeRotation(rotation)){
      case 90:return [x1,1000-y2,x2,1000-y1];
      case 180:return [1000-y2,1000-x2,1000-y1,1000-x1];
      case 270:return [1000-x2,y1,1000-x1,y2];
      default:return [...box];
    }
  }
  function rotatedSize(width,height,rotation){
    return rotation===90||rotation===270?{width:height,height:width}:{width,height};
  }
  function originalCrop({sx,sy,sw,sh},width,height,rotation){
    switch(normalizeRotation(rotation)){
      case 90:return {sx:sy,sy:height-sx-sw,sw:sh,sh:sw};
      case 180:return {sx:width-sx-sw,sy:height-sy-sh,sw,sh};
      case 270:return {sx:width-sy-sh,sy:sx,sw:sh,sh:sw};
      default:return {sx,sy,sw,sh};
    }
  }
  function drawRotated(ctx,drawable,{sx,sy,sw,sh},width,height,rotation){
    rotation=normalizeRotation(rotation);
    if(!rotation){ctx.drawImage(drawable,sx,sy,sw,sh,0,0,width,height);return;}
    ctx.save();
    try{
      if(rotation===90)ctx.translate(width,0);
      else if(rotation===180)ctx.translate(width,height);
      else ctx.translate(0,height);
      ctx.rotate(rotation*Math.PI/180);
      const size=rotatedSize(width,height,rotation);
      ctx.drawImage(drawable,sx,sy,sw,sh,0,0,size.width,size.height);
    }finally{ctx.restore();}
  }
  function orientedDrawable(drawable,width,height,rotation){
    rotation=normalizeRotation(rotation);
    if(!rotation)return drawable;
    const size=rotatedSize(width,height,rotation);
    const scale=Math.min(1,2600/Math.max(size.width,size.height));
    const canvas=element("canvas");
    canvas.width=Math.max(1,Math.round(size.width*scale));
    canvas.height=Math.max(1,Math.round(size.height*scale));
    const ctx=canvas.getContext("2d",{alpha:false});
    if(!ctx)throw Error("Canvas unavailable.");
    drawRotated(ctx,drawable,{sx:0,sy:0,sw:width,sh:height},canvas.width,canvas.height,rotation);
    return canvas;
  }

  function mount({root, file, regions = [], agreement = {}, rotations = []}) {
    if (teardown) {const previous=teardown;teardown=null;previous();}
    let stale = false;
    let sourceUrl = null;
    let pdf = null, loadingTask = null, loadingPromise = null;
    let pageNumber = 1;
    let totalPages = 1;
    const manualRotations=new Map();
    const rotationFor=page=>manualRotations.has(page)?manualRotations.get(page):
      normalizeRotation(Array.isArray(rotations)?rotations[page-1]:null);
    activeRotationFor=rotationFor;
    let selectedPath = null;
    let renderTicket = 0;
    const supported = Array.isArray(regions) ? regions.filter(safeRegion).slice(0,180) : [];
    const pdfInput = file && (file.type === "application/pdf" || /\.pdf$/i.test(file.name || ""));

    const panel = element("section","review-visual");
    const heading = element("div","review-visual-heading");
    const title = element("strong","","Document evidence");
    const subline = element("p","",
      "Boxes are AI-estimated positions, not verified OCR. Tap a region to correct its value.");
    heading.append(title, subline);
    panel.appendChild(heading);

    const caption = element("p","review-evidence-legend",
      "Colors describe how readable a zone appears to AI, not the probability that its value is correct. Green still requires review.");
    panel.appendChild(caption);
    const colorLegend = element("div","review-risk-legend");
    for (const [level,text] of [
      ["clear","Green · clear"], ["slight_uncertainty","Yellow · slight doubt"],
      ["ambiguous","Orange · ambiguous"], ["unreadable","Red · verify"]
    ]) {
      const legendItem=element("span","review-risk-legend-item");
      legendItem.append(element("i","risk-"+level),document.createTextNode(text));
      colorLegend.appendChild(legendItem);
    }
    panel.appendChild(colorLegend);

    const controls = element("div","review-evidence-pages");
    const previous = element("button","","Previous");
    const current = element("span","review-page-count","Page 1");
    const next = element("button","","Next");
    previous.type = next.type = "button";
    controls.append(previous,current,next);
    panel.appendChild(controls);
    const rotate=element("button","review-rotate-control ramp-viewer-control","Rotate ↻");
    rotate.type="button";
    rotate.setAttribute("aria-label","Rotate current page clockwise 90 degrees");
    rotate.title="Rotate preview only; original unchanged";
    panel.appendChild(rotate);

    const scroller = element("div","review-preview-scroll");
    const sheet = element("div","review-sheet");
    const imageSlot = element("div","review-sheet-image");
    const markers = element("div","review-sheet-markers");
    sheet.append(imageSlot,markers);
    scroller.appendChild(sheet);
    panel.appendChild(scroller);
    const status = element("p","review-preview-status","");
    panel.appendChild(status);

    const editor = element("div","review-evidence-editor");
    editor.hidden = true;
    const editorName = element("label","review-evidence-field-name");
    const editorTitle = element("span","review-evidence-input-title","Select a region");
    const correction = element("input","review-evidence-edit");
    correction.type = "text";
    correction.autocomplete = "off";
    editorName.append(editorTitle,correction);
    const actions = element("div","review-evidence-edit-actions");
    const apply = element("button","","Apply correction");
    const cancel = element("button","","Cancel");
    apply.type = cancel.type = "button";
    actions.append(apply,cancel);
    editor.append(editorName,actions);
    panel.appendChild(editor);

    const regionsList = element("div","review-region-list");
    panel.appendChild(regionsList);
    const anchor = root.querySelector(".review-warnings");
    root.insertBefore(panel,anchor||root.firstChild);

    function target(path) {
      return Array.from(root.querySelectorAll("[data-evidence-path]"))
        .find(input => input.dataset.evidencePath === path);
    }
    function historyLabel(path) {
      const key = path.includes("[") ? path.split("[")[0] : path;
      const h = agreement && agreement[key];
      if (h && typeof h.percent === "number" && h.sample_size >= 20)
        return h.percent.toFixed(1).replace(/\.0$/, "") + "% prior agreement · n=" + h.sample_size;
      return "Not calibrated";
    }
    function openEditor(region) {
      const input = target(region.field_path);
      if (!input) {
        status.textContent = "This region is not linked to an editable field. Use the fields below.";
        return;
      }
      selectedPath = region.field_path;
      editorTitle.textContent = readable(region.field_path) + " · " + qualityDetail(region) + " · " + historyLabel(region.field_path);
      correction.value = input.value || "";
      editor.hidden = false;
      markers.querySelectorAll(".review-region-marker").forEach(marker => {
        marker.classList.toggle("is-selected", marker.dataset.fieldPath === region.field_path);
      });
      correction.focus();
      editor.scrollIntoView({behavior:"smooth",block:"nearest"});
    }
    function paintMarkers() {
      markers.replaceChildren();
      regionsList.replaceChildren();
      const currentRegions = supported.filter(item => item.page === pageNumber && target(item.field_path));
      for (const region of currentRegions) {
        const [y1,x1,y2,x2] = rotateBox(region.box_2d,rotationFor(pageNumber));
        const button = element("button","review-region-marker risk-"+qualityFor(region));
        button.type = "button";
        button.dataset.fieldPath = region.field_path;
        button.style.top = y1 / 10 + "%";
        button.style.left = x1 / 10 + "%";
        button.style.width = (x2 - x1) / 10 + "%";
        button.style.height = (y2 - y1) / 10 + "%";
        button.title = readable(region.field_path) + " · " + qualityDetail(region) + " · " + historyLabel(region.field_path);
        button.setAttribute("aria-label", "Edit " + readable(region.field_path) + ". " + qualityDetail(region));
        button.addEventListener("click",() => openEditor(region));
        markers.appendChild(button);

        const row = element("button","review-region-row risk-"+qualityFor(region));
        row.type = "button";
        const name = element("span","",readable(region.field_path));
        const metric = element("small","",qualityDetail(region));
        const history = element("small","review-prior-accuracy",historyLabel(region.field_path));
        row.append(name,metric,history);
        row.addEventListener("click",() => openEditor(region));
        regionsList.appendChild(row);
      }
      if (!currentRegions.length)
        regionsList.appendChild(element("p","review-no-regions",
          "No reliably localized editable fields on this page. Review the text fields below."));
    }
    function updateNav() {
      current.textContent = "Page " + pageNumber + " / " + totalPages;
      previous.disabled = pageNumber <= 1;
      next.disabled = pageNumber >= totalPages;
    }
    function clearSheet() {
      imageSlot.replaceChildren();
      markers.replaceChildren();
      editor.hidden = true;
      selectedPath = null;
    }

    async function renderPage() {
      const ticket = ++renderTicket;
      clearSheet();
      updateNav();
      status.textContent = "Preparing document preview…";
      if (!file) {
        status.textContent = "Original file unavailable. Edit the extracted fields below.";
        return;
      }
      try {
        if (pdfInput) {
          if (!pdf) {
            if(!loadingPromise)loadingPromise=(async()=>{
              const lib=await loadPdfjs();
              if(stale)return null;
              const data=new Uint8Array(await file.arrayBuffer());
              if(stale)return null;
              loadingTask=lib.getDocument({data,isEvalSupported:false, enableScripting:false});
              return loadingTask.promise;
            })();
            const loaded=await loadingPromise;
            if(stale||ticket!==renderTicket||!loaded)return;
            pdf=loaded;
            totalPages=Math.min(pdf.numPages, 30);
            updateNav();
          }
          const page = await pdf.getPage(pageNumber);
          if (stale || ticket !== renderTicket) return;
          const natural = page.getViewport({scale:1});
          const viewport = page.getViewport({scale:Math.min(1.6, 760 / natural.width)});
          const canvas = element("canvas");
          canvas.width = Math.ceil(viewport.width);
          canvas.height = Math.ceil(viewport.height);
          const context = canvas.getContext("2d",{alpha:false});
          if (!context) throw Error("Canvas unavailable.");
          await page.render({canvasContext:context,viewport}).promise;
          if (stale || ticket !== renderTicket) return;
          imageSlot.replaceChildren(orientedDrawable(canvas,canvas.width,canvas.height,rotationFor(pageNumber)));
        } else {
          if (!sourceUrl) sourceUrl = URL.createObjectURL(file);
          const img = element("img");
          img.alt = "Original scanned document";
          img.src = sourceUrl;
          await img.decode();
          if (stale || ticket !== renderTicket) return;
          imageSlot.replaceChildren(orientedDrawable(img,img.naturalWidth,img.naturalHeight,rotationFor(pageNumber)));
        }
        status.textContent = "";
        updateNav();
        paintMarkers();
      } catch (error) {
        status.textContent = "Preview unavailable: " + (error.message || "could not display this document") +
          ". Editable extracted fields remain below.";
        markers.replaceChildren();
      }
    }

    rotate.addEventListener("click",()=>{
      manualRotations.set(pageNumber,(rotationFor(pageNumber)+90)%360);
      renderPage();
      root.dispatchEvent(new CustomEvent("billy-preview-rotation",{detail:{page:pageNumber}}));
    });
    previous.addEventListener("click",()=>{if(pageNumber>1){pageNumber--;renderPage();}});
    next.addEventListener("click",()=>{if(pageNumber<totalPages){pageNumber++;renderPage();}});
    apply.addEventListener("click",()=>{
      if (!selectedPath) return;
      const input = target(selectedPath);
      if (input) {
        input.value = correction.value;
        input.dispatchEvent(new Event(input.tagName === "SELECT" ? "change" : "input",{bubbles:true}));
      }
      editor.hidden = true;
      selectedPath = null;
      paintMarkers();
    });
    cancel.addEventListener("click",()=>{editor.hidden=true;selectedPath=null;paintMarkers();});
    correction.addEventListener("keydown",event=>{
      if(event.key==="Enter"){event.preventDefault();apply.click();}
      else if(event.key==="Escape"){event.preventDefault();cancel.click();}
    });
    updateNav();
    renderPage();
    teardown = () => {
      stale = true;
      if(activeRotationFor===rotationFor)activeRotationFor=()=>0;
      renderTicket++;
      if (sourceUrl) URL.revokeObjectURL(sourceUrl);
      // PDF.js 6 removed PDFDocumentProxy.destroy(). Release its loading task.
      // Cleanup must never prevent the next document review from mounting.
      if(loadingTask)void Promise.resolve().then(()=>loadingTask.destroy()).catch(()=>{});
      panel.remove();
    };
  }
  window.BillyRegions = {mount, safeRegion, qualityFor, qualityDetail, normalizeRotation, rotateBox, rotatedSize, originalCrop, drawRotated, orientedDrawable, rotationFor:page=>activeRotationFor(page)};
})();
