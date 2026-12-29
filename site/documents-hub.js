/* Billy Uploaded Documents visual hub. All aircraft are explicit fleet entries.
   Fleet photos are supplied aircraft-specific assets. */
(() => {
  "use strict";
  const fleet=[
    {registration:"YR-WNT",model:"Cessna 560XL Citation XLS+",photo:"./fleet/yr-wnt.webp"},
    {registration:"YR-DSR",model:"Gulfstream G200",photo:"./fleet/yr-dsr.webp"},
    {registration:"YR-WHO",model:"Honda Aircraft",photo:"./fleet/yr-who.webp"},
    {registration:"YR-DDN",model:"Embraer Phenom 300E",photo:"./fleet/yr-ddn.webp"},
    {registration:"YR-WSF",model:"Cirrus SF50",photo:"./fleet/yr-wsf.webp"},
    {registration:"YR-NKA",model:"Cirrus SF50",photo:"./fleet/yr-nka.webp"},
    {registration:"YR-BIG",model:"Raytheon Beechjet 400A",photo:"./fleet/yr-big.webp"}
  ];
  const views=["All","Aircraft","Services","Airports","Vendors","Flights"];
  const glyphs={
    All:["M8 3h11a2 2 0 0 1 2 2v12","M5 7h11a2 2 0 0 1 2 2v11H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2z","M7 12h7","M7 16h7"],
    Aircraft:["M12 2l3 8 7 4v3l-9-3v5l3 2v2l-4-1-4 1v-2l3-2v-5l-9 3v-3l7-4z"],
    Services:["M3 7l9-4 9 4-9 4z","M3 12l9 4 9-4","M3 17l9 4 9-4"],
    Airports:["M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0z","M12 13a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"],
    Vendors:["M20.6 13.1l-7.5 7.5a2 2 0 0 1-2.8 0L3 13.3V4h9.3l8.3 8.3a1 1 0 0 1 0 .8z","M8 8h.01"],
    Calendar:["M5 4h14a2 2 0 0 1 2 2v14H3V6a2 2 0 0 1 2-2z","M7 2v4","M17 2v4","M3 9h18"],
    Money:["M3 5h18v14H3z","M7 12h.01","M17 12h.01","M12 9a3 3 0 1 0 0 6 3 3 0 1 0 0-6z"],
    // Recognizable plane departing a runway (Lucide plane-takeoff), rather than an abstract route.
    Flights:["M2 22h20","M6.36 17.4 4 17l-2-4 1.1-.55a2 2 0 0 1 1.8 0l.17.1a2 2 0 0 0 1.8 0L8 12 5 6l.9-.45a2 2 0 0 1 2.09.2l4.02 3a2 2 0 0 0 2.1.2l4.19-2.06a2.41 2.41 0 0 1 1.73-.17L21 7a1.4 1.4 0 0 1 .87 1.99l-.38.76c-.23.46-.6.84-1.07 1.08L7.58 17.2a2 2 0 0 1-1.22.18Z"]
  };
  const make=(tag,cls,content)=>{
    const node=document.createElement(tag);
    if(cls)node.className=cls;
    if(content!==undefined)node.textContent=String(content);
    return node;
  };
  function icon(type,cls){
    const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
    svg.setAttribute("viewBox","0 0 24 24");svg.setAttribute("fill","none");
    svg.setAttribute("stroke","currentColor");svg.setAttribute("stroke-width","1.55");
    svg.setAttribute("stroke-linecap","round");svg.setAttribute("stroke-linejoin","round");
    svg.setAttribute("aria-hidden","true");svg.classList.add(cls||"billy-hub-symbol");
    for(const d of glyphs[type]||glyphs.All){
      const path=document.createElementNS("http://www.w3.org/2000/svg","path");
      path.setAttribute("d",d);svg.append(path);
    }
    return svg;
  }
  let root=null,heading=null,help=null,attentionSlot=null,processingSlot=null,archiveSummary=null,homeGrid=null;
  function mount(list,toolbar){
    if(root?.isConnected)return;
    heading=list.parentElement?.querySelector(".simple-heading")||null;
    help=heading?.querySelector(".billy-doc-info")||null;
    if(heading){
      // Keep the actionable inbox beside, not inside, the h1. That preserves
      // the heading's accessible name as exactly "Uploaded Documents".
      const headingRow=make("div","billy-hub-heading-row");
      attentionSlot=make("div","billy-hub-attention-slot");
      heading.before(headingRow);
      processingSlot=make("div","billy-hub-processing-slot");processingSlot.hidden=true;
      headingRow.append(heading,processingSlot,attentionSlot);
      archiveSummary=make("div","billy-archive-summary");
      archiveSummary.setAttribute("role","status");headingRow.after(archiveSummary);
    }
    root=make("div","billy-hub-content");
    toolbar.before(root);
  }
  function renderArchiveSummary(state){
    if(!archiveSummary)return;
    const records=state.records.map(row=>row.__billyRecord).filter(Boolean);
    const counts=window.BillyDocumentsIndex?.ledgerCounts?.(records);
    archiveSummary.replaceChildren();
    if(!counts)return;
    const copy=make("div","billy-archive-summary-copy");
    const status=state.archiveStatus;
    if(status==="loading"||status==="unavailable"){
      copy.append(make("strong","",status==="loading"?"Loading cloud inventory…":"Cloud inventory unavailable"));
    }else{
      copy.append(make("strong","",counts.total+" "+(status==="complete"?"cloud records":"cloud records loaded · partial")));
      copy.append(make("span","",counts.approved+" approved · "+counts.extracted+" awaiting approval"+(counts.other?" · "+counts.other+" other":"")));
      if(state.loadedAt)copy.append(make("small","", "As of "+new Date(state.loadedAt).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit",second:"2-digit"})));
    }
    const refresh=make("button","simple-secondary-action billy-hub-refresh","Refresh inventory");refresh.type="button";
    refresh.disabled=status==="loading"||state.deleting;
    refresh.addEventListener("click",()=>{state.reload?.();void window.BillyHQ?.refresh?.();void window.BillyBackground?.refresh?.();});
    archiveSummary.append(copy,refresh);
  }
  function header(state,navigate,stableHome=false){
    if(!heading)return;
    renderArchiveSummary(state);
    const title=state.aircraft|| (state.mode==="Home"?"Uploaded Documents":state.mode);
    const label=make("span","billy-hub-title",title);
    heading.replaceChildren();
    if(state.mode!=="Home"&&state.mode!=="Attention"){
      const iconSurface=make("span","billy-hub-heading-icon");
      iconSurface.append(icon(state.mode,"billy-hub-title-symbol"));
      heading.append(iconSurface);
    }
    heading.append(label);
    if(state.mode==="Home"&&help)heading.append(help);
    attentionSlot?.replaceChildren();
    const count=window.BillyOrganizer?.count?.()||0;
    if(state.mode==="Home"&&count>0&&attentionSlot){
      const attention=make("button","billy-hub-attention");
      attention.type="button";
      attention.setAttribute("aria-label",
        "Organization: "+count+" approved document"+(count===1?"":"s")+" to organize");
      attention.append(make("span","billy-hub-attention-icon","!"));
      const copy=make("span","billy-hub-attention-copy");
      copy.append(make("strong","","Organization"),
        make("span","",count+" approved to organize"));
      attention.append(copy,make("span","billy-hub-attention-count",String(count)));
      attention.addEventListener("click",()=>navigate("Attention"));
      attentionSlot.append(attention);
    }
    if(attentionSlot)attentionSlot.hidden=!attentionSlot.childElementCount;
    if(processingSlot){
      if(state.mode!=="Home"){processingSlot.hidden=true;processingSlot.replaceChildren();}
      else if(!stableHome||processingSlot.hidden||!processingSlot.childElementCount){
        processingSlot.hidden=false;window.BillyBackground?.renderBubbles?.(processingSlot);
      }
    }
  }
  function photoBlock(aircraft,hero=false){
    const photo=make("div",hero?"billy-fleet-hero-image":"billy-fleet-photo");
    const placeholder=()=>{
      photo.replaceChildren(icon("Aircraft","billy-fleet-placeholder"));
      photo.setAttribute("aria-label","Aircraft photo unavailable");
    };
    if(aircraft.photo){
      const img=make("img");img.alt=aircraft.registration+" aircraft photo";
      img.loading="lazy";img.decoding="async";
      img.addEventListener("error",placeholder,{once:true});
      photo.append(img);img.src=aircraft.photo;
    }else placeholder();
    return photo;
  }
  function render(state,navigate){
    if(!root?.isConnected)return;
    const section=root.closest("#simpleUploaded");
    if(section)section.dataset.billyDocView=state.mode==="Aircraft"&&state.aircraft?"AircraftDetail":state.mode;
    const stableHome=state.mode==="Home"&&homeGrid?.parentElement===root;
    header(state,navigate,stableHome);
    // The historic entrance animation belongs to navigation, not archive pagination.
    // Keep the original bubble DOM (and hover/focus state) while live counts refresh.
    if(stableHome)return;
    homeGrid=null;
    root.replaceChildren();
    if(state.mode==="Home"){
      const grid=make("div","billy-hub-grid");
      for(const view of views){
        const card=make("button","billy-hub-app");
        card.type="button";card.setAttribute("aria-label","Open "+view);
        const circle=make("span","billy-hub-circle");
        circle.append(icon(view));
        card.append(circle,make("span","billy-hub-label",view));
        card.addEventListener("click",()=>navigate(view));
        grid.append(card);
      }
      // Layout follows visible bubble count. Needs attention is a separate header action.
      grid.dataset.count=String(grid.childElementCount);
      root.append(grid);homeGrid=grid;
      return;
    }
    if(state.mode==="Attention"){
      window.BillyOrganizer?.render?.(root);
      return;
    }
    if(state.mode!=="Aircraft")return;
    if(!state.aircraft){
      const grid=make("div","billy-fleet-grid");
      for(const aircraft of fleet){
        const card=make("button","billy-fleet-card");
        card.type="button";card.setAttribute("aria-label","Open "+aircraft.registration);
        card.append(photoBlock(aircraft));
        const info=make("span","billy-fleet-card-info");
        info.append(make("strong","billy-fleet-registration",aircraft.registration));
        info.append(make("span","billy-fleet-model",aircraft.model));
        card.append(info);
        card.addEventListener("click",()=>navigate("Aircraft",aircraft.registration));
        grid.append(card);
      }
      // Only unknown registrations or missing associations appear here, never
      // as extra aircraft cards generated from unreliable OCR.
      const known=new Set(fleet.map(a=>a.registration));
      const unmatched=state.records.filter(row=>{
        const reg=row.__billyDocument?.aircraft||"Unassigned";
        return !known.has(reg);
      }).length;
      root.append(grid);
      if(unmatched){
        const unmatchedButton=make("button","billy-fleet-unassigned","Unassigned · "+unmatched);
        unmatchedButton.type="button";
        unmatchedButton.addEventListener("click",()=>navigate("Aircraft","Unassigned"));
        root.append(unmatchedButton);
      }
      return;
    }
    const found=fleet.find(a=>a.registration===state.aircraft);
    const aircraft=found||{registration:"Unassigned",model:"Unmatched documents",photo:null};
    const hero=make("div","billy-fleet-hero");
    hero.append(photoBlock(aircraft,true));
    const text=make("div","billy-fleet-hero-copy");
    text.append(make("strong","",aircraft.registration),make("span","",aircraft.model));
    hero.append(text);root.append(hero);
  }
  function resetHome(){homeGrid=null;}
  window.BillyDocumentsHub={fleet,mount,render,icon,resetHome};
})();
