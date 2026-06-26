const SCHEMA_VERSION = 4;
const DATA_VERSION = ORIGINAL_DATA.dataVersion;
const STORAGE_KEY = "catalogoComercialMaestroV4";

let state = loadState();
let activeView = "dashboard";
let productView = "grid";
let productFilters = {q:"",segment:"",family:"",type:"",provider:"",recommendation:""};
let packageQuery = "";
let projectName = "";
let builderItems = [];

function clone(obj){ return JSON.parse(JSON.stringify(obj)); }
function esc(s){ return String(s ?? "").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"}[c])); }
function num(v){ const n=Number(v); return Number.isFinite(n)?n:0; }
function nullableNum(v){ if(v===null||v===undefined||v==="")return null; const n=Number(v); return Number.isFinite(n)?n:null; }
function positive(v){ const n=nullableNum(v); return n!==null&&n>0?n:null; }
function clamp(v,min,max){ return Math.min(max,Math.max(min,v)); }
function money(v){ return v===null||v===undefined||v===""||!Number.isFinite(Number(v))?"—":new Intl.NumberFormat("es-MX",{style:"currency",currency:"MXN",minimumFractionDigits:2}).format(Number(v)); }
function pct(v){ return v===null||v===undefined||v===""||!Number.isFinite(Number(v))?"—":new Intl.NumberFormat("es-MX",{style:"percent",minimumFractionDigits:1,maximumFractionDigits:1}).format(Number(v)); }
function initials(s){ return (s||"P").split(/\s+/).filter(Boolean).slice(0,2).map(x=>x[0]).join("").toUpperCase(); }
function unique(arr){ return [...new Set(arr.filter(Boolean))].sort((a,b)=>String(a).localeCompare(String(b),"es")); }
function safeUrl(value){
  if(!value)return "";
  try{ const u=new URL(String(value),location.href); return ["http:","https:"].includes(u.protocol)?u.href:""; }
  catch{return "";}
}
function toast(msg){ const el=document.getElementById("toast"); el.textContent=msg; el.classList.add("show"); setTimeout(()=>el.classList.remove("show"),2300); }
function roundUp(value,multiple){ const m=Math.max(1,num(multiple)||1); return Math.ceil(value/m)*m; }
function activeProducts(){ return state.products.filter(p=>p.active!=="No"); }
function getProduct(id){ return state.products.find(p=>p.id===id); }

function validateState(obj){
  if(!obj||typeof obj!=="object")throw new Error("Objeto inválido");
  if(obj.schemaVersion!==SCHEMA_VERSION)throw new Error("Versión incompatible");
  for(const key of ["config","products","packages","compatibility","projects"]){
    if(key==="config"){ if(!obj.config||typeof obj.config!=="object")throw new Error("Configuración faltante"); }
    else if(!Array.isArray(obj[key]))throw new Error(`Falta ${key}`);
  }
  const ids=new Set();
  for(const p of obj.products){
    if(!p||typeof p.id!=="string"||!p.id||ids.has(p.id))throw new Error("IDs de producto inválidos o duplicados");
    ids.add(p.id);
  }
  return obj;
}
function loadState(){
  try{
    const raw=localStorage.getItem(STORAGE_KEY);
    if(raw){
      const parsed=validateState(JSON.parse(raw));
      if(parsed.dataVersion===DATA_VERSION)return parsed;
    }
  }catch(e){ console.warn("No se pudo cargar el estado guardado:",e); }
  return clone(ORIGINAL_DATA);
}
function saveState(message="Cambios guardados",full=false){
  state.schemaVersion=SCHEMA_VERSION;
  state.dataVersion=DATA_VERSION;
  localStorage.setItem(STORAGE_KEY,JSON.stringify(state));
  toast(message);
  if(full)renderAll(); else renderActive();
}
function resetState(){
  if(!confirm("¿Restaurar la última base maestra y eliminar los cambios guardados en este navegador?"))return;
  state=clone(ORIGINAL_DATA); builderItems=[]; localStorage.removeItem(STORAGE_KEY); renderAll(); toast("Base maestra restaurada");
}

function chooseProductCost(p){
  const pm=positive(p.powermeCostNet);
  const suUsd=positive(p.solaramaCostUsd);
  const su=suUsd?suUsd*num(state.config.exchangeRate):null;
  const override=p.providerOverride||"";
  if(override==="PowerMe"&&pm)return {provider:"PowerMe",net:pm,solaramaMxn:su};
  if(override==="Solarama"&&su)return {provider:"Solarama",net:su,solaramaMxn:su};
  if(pm&&su)return pm<=su?{provider:"PowerMe",net:pm,solaramaMxn:su}:{provider:"Solarama",net:su,solaramaMxn:su};
  if(pm)return {provider:"PowerMe",net:pm,solaramaMxn:su};
  if(su)return {provider:"Solarama",net:su,solaramaMxn:su};
  return {provider:"Pendiente",net:null,solaramaMxn:su};
}
function productCalc(p){
  const cost=chooseProductCost(p);
  const vat=num(state.config.vat);
  const netCost=cost.net;
  const grossCost=netCost!==null?netCost*(1+vat):null;
  const activeFloor=positive(p.activeMarketFloorGross);
  const providerPublic=positive(p.powermePublicGross);
  const normalRef=positive(p.normalMarketReferenceGross);
  const competition=activeFloor&&providerPublic?Math.min(activeFloor,providerPublic):(activeFloor||providerPublic||normalRef||null);
  const sale=positive(p.suggestedSaleGross);
  const shipping=Math.max(0,num(p.shippingGross??state.config.defaultShipping));
  const insurance=Math.max(0,num(p.insuranceGross??state.config.insurance));
  const other=Math.max(0,num(p.otherCostsGross??state.config.otherCosts));
  const feeRate=p.paymentFeeRate===null||p.paymentFeeRate===undefined?num(state.config.paymentFee):Math.max(0,num(p.paymentFeeRate));
  const adRate=p.advertisingRate===null||p.advertisingRate===undefined?num(state.config.advertising):Math.max(0,num(p.advertisingRate));
  const fee=sale?sale*feeRate:0;
  const advertising=sale?sale*adRate:0;
  const cashCost=grossCost!==null?grossCost+shipping+insurance+other+fee+advertising:null;
  const cashProfit=sale&&cashCost!==null?sale-cashCost:null;
  const saleNet=sale?sale/(1+vat):null;
  const economicProfit=saleNet&&netCost!==null?saleNet-netCost-shipping-insurance-other-fee-advertising:null;
  const margin=economicProfit!==null&&saleNet>0?economicProfit/saleNet:null;
  const compMargin=competition&&grossCost!==null?(competition-(grossCost+shipping+insurance+other+competition*(feeRate+adRate)))/competition:null;
  let recommendation="PENDIENTE";
  if(p.active==="No")recommendation="INACTIVO";
  else if(!sale||netCost===null)recommendation=(p.validation==="Proyecto"||String(p.priceState||"").includes("proyecto"))?"PENDIENTE / PROYECTO":"PENDIENTE";
  else if(competition&&grossCost!==null&&competition<grossCost)recommendation="NO COMPETIR";
  else if(margin>=num(state.config.minMarginForAds))recommendation="PUBLICAR";
  else if(margin>=num(state.config.controlMargin))recommendation="PUBLICAR CON CONTROL";
  else if(margin>=num(state.config.minOrderMargin))recommendation="BAJO PEDIDO";
  else recommendation="NO ANUNCIAR";
  if(p.recommendationMaster)recommendation=p.recommendationMaster;
  return {provider:cost.provider,solaramaMxn:cost.solaramaMxn,netCost,grossCost,competition,sale,shipping,insurance,other,feeRate,adRate,fee,advertising,cashCost,cashProfit,saleNet,economicProfit,margin,compMargin,recommendation};
}
function recClass(r){
  if(r==="PUBLICAR")return"badge-green";
  if(r==="PUBLICAR CON CONTROL")return"badge-cyan";
  if(r==="BAJO PEDIDO")return"badge-yellow";
  if(r==="NO ANUNCIAR"||r==="NO COMPETIR")return"badge-red";
  if(r==="INACTIVO")return"badge-gray";
  return"badge-purple";
}
function marginClass(m){
  if(m===null||!Number.isFinite(m))return"badge-gray";
  if(m>=.35)return"badge-green";
  if(m>=num(state.config.targetMargin))return"badge-cyan";
  if(m>=num(state.config.minMarginForAds))return"badge-yellow";
  return"badge-red";
}
function priceStatusClass(s){
  if(String(s||"").includes("completo"))return"badge-green";
  if(String(s||"").includes("variante"))return"badge-yellow";
  if(String(s||"").toLowerCase().includes("pendiente")||String(s||"").includes("Falta"))return"badge-red";
  return"badge-gray";
}
function imageHTML(p){
  const src=safeUrl(p.image);
  if(!src)return `<div class="fallback">${esc(initials(p.name))}</div>`;
  return `<img src="${esc(src)}" alt="${esc(p.name)}" onerror="this.outerHTML='<div class=&quot;fallback&quot;>${esc(initials(p.name))}</div>'">`;
}
function sourceLink(url,label="Abrir fuente"){
  const safe=safeUrl(url); return safe?`<a class="source-link" href="${esc(safe)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`:"—";
}
function kpi(label,value,foot){return `<div class="kpi"><div class="kpi-label">${esc(label)}</div><div class="kpi-value">${value}</div><div class="kpi-foot">${esc(foot)}</div></div>`;}
function alertItem(color,title,text){return `<div class="alert"><span class="alert-dot" style="background:var(--${color})"></span><div><strong>${esc(title)}</strong><small>${esc(text)}</small></div></div>`;}

function packageCalc(pkg){
  let suggestedComponentsGross=0,competitionGross=0,costNet=0,missing=[];
  for(const item of (pkg.components||[])){
    const p=getProduct(item.productId);
    const q=Math.max(0,num(item.qty));
    if(!p||q<=0){missing.push(item.name||item.productId||"Componente");continue;}
    const c=productCalc(p);
    if(!c.sale||c.netCost===null){missing.push(p.name);continue;}
    suggestedComponentsGross+=c.sale*q;
    competitionGross+=(c.competition||c.sale)*q;
    costNet+=c.netCost*q;
  }
  if(positive(pkg.specialCostNet))costNet=positive(pkg.specialCostNet);
  const shipping=Math.max(0,num(pkg.shippingGross??state.config.defaultShipping));
  const insurance=Math.max(0,num(state.config.insurance));
  const other=Math.max(0,num(state.config.otherCosts));
  const feeRate=Math.max(0,num(state.config.paymentFee));
  const adRate=Math.max(0,num(state.config.advertising));
  const discount=clamp(num(pkg.discount),0,.95);
  let sale=positive(pkg.suggestedSaleGross);
  if(!pkg.manualSale||!sale)sale=suggestedComponentsGross?roundUp(suggestedComponentsGross*(1-discount),state.config.rounding):null;
  const directActive=positive(pkg.directComboGross)&&/visible|activo|comprar/i.test(String(pkg.directComboStatus||""));
  const market=directActive?Math.min(competitionGross||Infinity,positive(pkg.directComboGross)):(competitionGross||positive(pkg.directComboGross)||null);
  const grossHardware=costNet>0?costNet*(1+num(state.config.vat)):null;
  const fee=sale?sale*feeRate:0, advertising=sale?sale*adRate:0;
  const totalCost=grossHardware!==null?grossHardware+shipping+insurance+other+fee+advertising:null;
  const profit=sale&&totalCost!==null?sale-totalCost:null;
  const margin=profit!==null&&sale>0?profit/sale:null;
  const fixed=grossHardware!==null?grossHardware+shipping+insurance+other:null;
  const denominator=1-num(state.config.targetMargin)-feeRate-adRate;
  const requiredSale=fixed!==null&&denominator>0?fixed/denominator:null;
  const maxDiscount=suggestedComponentsGross&&requiredSale!==null?clamp(1-requiredSale/suggestedComponentsGross,0,.95):0;
  let status="PENDIENTE";
  if(missing.length||!sale||grossHardware===null)status="PENDIENTE";
  else if(market&&sale>market*1.05)status="REVISAR PRECIO";
  else if(margin>=num(state.config.minMarginForAds))status="PUBLICAR";
  else if(margin>=num(state.config.controlMargin))status="PUBLICAR CON CONTROL";
  else if(margin>=num(state.config.minOrderMargin))status="BAJO PEDIDO";
  else status="NO OFRECER";
  return {suggestedComponentsGross,competitionGross,costNet,missing,shipping,insurance,other,feeRate,adRate,discount,sale,directActive,market,grossHardware,totalCost,profit,margin,maxDiscount,status};
}
function packageStatusClass(s){
  if(s==="PUBLICAR")return"badge-green";
  if(s==="PUBLICAR CON CONTROL")return"badge-cyan";
  if(s==="BAJO PEDIDO")return"badge-yellow";
  if(s==="REVISAR PRECIO")return"badge-orange";
  if(s==="NO OFRECER")return"badge-red";
  return"badge-gray";
}

function projectRowCalc(r){
  const pm=positive(r.powermeCostNet);
  const su=positive(r.solaramaCostUsd)?positive(r.solaramaCostUsd)*num(state.config.exchangeRate):null;
  let provider="Pendiente",net=null;
  if(r.providerOverride==="PowerMe"&&pm){provider="PowerMe";net=pm;}
  else if(r.providerOverride==="Solarama"&&su){provider="Solarama";net=su;}
  else if(pm&&su){provider=pm<=su?"PowerMe":"Solarama";net=Math.min(pm,su);}
  else if(pm){provider="PowerMe";net=pm;}
  else if(su){provider="Solarama";net=su;}
  const qty=Math.max(0,num(r.qty));
  const publicNet=positive(r.publicUnitNet)||0;
  return {provider,net,solaramaMxn:su,qty,publicNet,publicSubtotal:publicNet*qty,costSubtotal:(net||0)*qty,grossCostSubtotal:(net||0)*(1+num(state.config.vat))*qty};
}
function projectTotals(rows){
  let publicNet=0,costNet=0,grossCost=0;
  rows.forEach(r=>{const c=projectRowCalc(r);publicNet+=c.publicSubtotal;costNet+=c.costSubtotal;grossCost+=c.grossCostSubtotal;});
  const publicGross=publicNet*(1+num(state.config.vat));
  const profitNet=publicNet-costNet;
  return {publicNet,publicGross,costNet,grossCost,profitNet,margin:publicNet?profitNet/publicNet:null};
}

document.getElementById("mainNav").addEventListener("click",e=>{
  const btn=e.target.closest(".nav-tab"); if(!btn)return;
  activeView=btn.dataset.view;
  document.querySelectorAll(".nav-tab").forEach(x=>x.classList.toggle("active",x===btn));
  document.querySelectorAll(".view").forEach(x=>x.classList.remove("active"));
  document.getElementById("view-"+activeView).classList.add("active");
  renderActive();
});
document.getElementById("globalSearch").addEventListener("input",e=>{
  const q=e.target.value.trim();
  if(activeView==="products"){productFilters.q=q;renderProducts();}
  else if(activeView==="compatibility")renderCompatibility(q);
  else if(activeView==="packages"){packageQuery=q;renderPackages();}
  else{activeView="products";productFilters.q=q;document.querySelector('[data-view="products"]').click();}
});
document.addEventListener("click",e=>{
  const el=e.target.closest("[data-action]"); if(!el)return;
  const action=el.dataset.action,id=el.dataset.id;
  if(action==="open-product")openProduct(id);
  else if(action==="edit-product")editProduct(id);
  else if(action==="save-product")saveProductEdit(id);
  else if(action==="open-package")openPackage(id);
  else if(action==="edit-package")editPackage(id);
  else if(action==="save-package")savePackageEdit(id);
  else if(action==="remove-builder")removeBuilderItem(Number(el.dataset.index));
  else if(action==="project-tab"){projectName=el.dataset.name;renderProjects();}
  else if(action==="not-recommended")showNotRecommended();
});
document.addEventListener("change",e=>{
  const el=e.target;
  if(el.matches("[data-project-id][data-field]"))updateProjectField(el.dataset.projectId,el.dataset.field,el.value);
});
function renderAll(){renderDashboard();renderProducts();renderPackages();renderBuilder();renderCompatibility();renderProjects();renderConfig();}
function renderActive(){({dashboard:renderDashboard,products:renderProducts,packages:renderPackages,builder:renderBuilder,compatibility:renderCompatibility,projects:renderProjects,config:renderConfig}[activeView]||renderDashboard)();}

function renderDashboard(){
  const products=activeProducts();
  const calcs=products.map(p=>({p,c:productCalc(p)}));
  const priced=calcs.filter(x=>x.c.margin!==null);
  const avg=priced.length?priced.reduce((s,x)=>s+x.c.margin,0)/priced.length:0;
  const byProvider={PowerMe:0,Solarama:0,Pendiente:0};
  calcs.forEach(x=>byProvider[x.c.provider]=(byProvider[x.c.provider]||0)+1);
  const packageCalcs=state.packages.filter(p=>p.active!=="No").map(p=>({p,c:packageCalc(p)}));
  const segments={}; products.forEach(p=>segments[p.segment]=(segments[p.segment]||0)+1);
  const maxSeg=Math.max(...Object.values(segments),1);
  const top=priced.filter(x=>["PUBLICAR","PUBLICAR CON CONTROL"].includes(x.c.recommendation)).sort((a,b)=>b.c.margin-a.c.margin).slice(0,7);
  const noCompete=calcs.filter(x=>x.c.recommendation==="NO COMPETIR").slice(0,4);
  const pending=calcs.filter(x=>x.c.recommendation.startsWith("PENDIENTE")).slice(0,4);
  const stale=products.filter(p=>String(p.marketReferenceType||"").includes("confirmar vigencia")).slice(0,4);
  document.getElementById("view-dashboard").innerHTML=`
    <div class="page-head"><div><h1>Dashboard comercial real</h1><p>Proveedor más barato, IVA, mercado, gastos y margen económico.</p></div>
      <div class="actions"><button class="btn" onclick="exportProductsCSV()">Exportar productos CSV</button><button class="btn btn-primary" onclick="document.querySelector('[data-view=builder]').click()">Crear paquete</button></div>
    </div>
    <div class="kpi-grid">
      ${kpi("Productos activos",products.length,"Base maestra integrada")}
      ${kpi("PowerMe",byProvider.PowerMe||0,"Mejor costo calculado")}
      ${kpi("Solarama",byProvider.Solarama||0,"Mejor costo calculado")}
      ${kpi("Margen promedio",pct(avg),"Después de gastos configurados")}
      ${kpi("Paquetes publicables",packageCalcs.filter(x=>["PUBLICAR","PUBLICAR CON CONTROL"].includes(x.c.status)).length,`${state.packages.length} paquetes registrados`)}
    </div>
    <div class="grid-2">
      <div class="panel"><div class="panel-title"><h2>Productos por segmento</h2><span>${products.length} productos</span></div>
        ${Object.entries(segments).sort((a,b)=>b[1]-a[1]).map(([name,count])=>`<div class="segment-row"><div class="segment-name">${esc(name)}</div><div class="bar"><i style="width:${count/maxSeg*100}%"></i></div><div class="segment-count">${count}</div></div>`).join("")}
      </div>
      <div class="panel"><div class="panel-title"><h2>Alertas comerciales</h2><span>Revisión requerida</span></div><div class="alert-list">
        ${noCompete.map(x=>alertItem("red",x.p.name,`La referencia de competencia está debajo del costo con IVA: ${money(x.c.competition)}.`)).join("")}
        ${pending.map(x=>alertItem("yellow",x.p.name,"Falta costo, precio de venta o validación del producto.")).join("")}
        ${stale.map(p=>alertItem("orange",p.name,"El precio visible proviene de una campaña vencida; confirmar vigencia e inventario.")).join("")}
        ${!noCompete.length&&!pending.length&&!stale.length?alertItem("green","Sin alertas críticas","La base no tiene alertas inmediatas con la configuración actual."):""}
      </div></div>
    </div>
    <div class="panel" style="margin-top:18px"><div class="panel-title"><h2>Mejores oportunidades</h2><span>Ordenadas por margen económico</span></div>
      <div class="table-wrap"><table><thead><tr><th>Producto</th><th>Proveedor</th><th>Costo con IVA</th><th>Competencia</th><th>Venta sugerida</th><th>Utilidad</th><th>Margen</th><th>Estado</th></tr></thead><tbody>
      ${top.map(({p,c})=>`<tr><td><div class="cell-title">${esc(p.name)}</div><div class="cell-sub">${esc(p.segment)}</div></td><td>${esc(c.provider)}</td><td>${money(c.grossCost)}</td><td>${money(c.competition)}</td><td>${money(c.sale)}</td><td>${money(c.cashProfit)}</td><td>${pct(c.margin)}</td><td><span class="badge ${recClass(c.recommendation)}">${esc(c.recommendation)}</span></td></tr>`).join("")}
      </tbody></table></div>
    </div>`;
}

function filteredProducts(){
  return activeProducts().filter(p=>{
    const c=productCalc(p),q=productFilters.q.toLowerCase();
    const text=[p.name,p.segment,p.family,p.type,p.model,p.notes,p.commercialNotes].join(" ").toLowerCase();
    return (!q||text.includes(q))
      &&(!productFilters.segment||p.segment===productFilters.segment)
      &&(!productFilters.family||p.family===productFilters.family)
      &&(!productFilters.type||p.type===productFilters.type)
      &&(!productFilters.provider||c.provider===productFilters.provider)
      &&(!productFilters.recommendation||c.recommendation===productFilters.recommendation);
  });
}
function optionList(values,current,label="Todos"){
  return `<option value="">${esc(label)}</option>`+values.map(v=>`<option value="${esc(v)}" ${v===current?"selected":""}>${esc(v)}</option>`).join("");
}
function renderProducts(){
  const list=filteredProducts();
  const segments=unique(activeProducts().map(p=>p.segment)),families=unique(activeProducts().map(p=>p.family)),types=unique(activeProducts().map(p=>p.type));
  document.getElementById("view-products").innerHTML=`
    <div class="page-head"><div><h1>Productos</h1><p>Costos PowerMe–Solarama, IVA, mercado y recomendación comercial.</p></div><div class="actions"><button class="btn" onclick="exportProductsCSV()">Exportar CSV</button></div></div>
    <div class="filters">
      <input id="pf-q" class="control" placeholder="Buscar producto..." value="${esc(productFilters.q)}">
      <select id="pf-segment" class="control">${optionList(segments,productFilters.segment,"Segmentos")}</select>
      <select id="pf-family" class="control">${optionList(families,productFilters.family,"Familias")}</select>
      <select id="pf-type" class="control">${optionList(types,productFilters.type,"Tipos")}</select>
      <select id="pf-provider" class="control">${optionList(["PowerMe","Solarama","Pendiente"],productFilters.provider,"Proveedores")}</select>
      <select id="pf-rec" class="control">${optionList(["PUBLICAR","PUBLICAR CON CONTROL","BAJO PEDIDO","NO ANUNCIAR","NO COMPETIR","PENDIENTE","PENDIENTE / PROYECTO"],productFilters.recommendation,"Recomendación")}</select>
      <div class="view-toggle"><button id="gridBtn" class="${productView==="grid"?"active":""}">▦</button><button id="tableBtn" class="${productView==="table"?"active":""}">☷</button></div>
    </div>
    <div class="results-line"><span>${list.length} resultados</span><span>Tipo de cambio: ${money(state.config.exchangeRate).replace("$","")} MXN/USD</span></div>
    ${productView==="grid"?`<div class="product-grid">${list.map(productCard).join("")}</div>`:productTable(list)}`;
  const bind=(id,key)=>{const el=document.getElementById(id);if(el)el.addEventListener(id==="pf-q"?"input":"change",e=>{productFilters[key]=e.target.value;renderProducts();});};
  bind("pf-q","q");bind("pf-segment","segment");bind("pf-family","family");bind("pf-type","type");bind("pf-provider","provider");bind("pf-rec","recommendation");
  document.getElementById("gridBtn")?.addEventListener("click",()=>{productView="grid";renderProducts();});
  document.getElementById("tableBtn")?.addEventListener("click",()=>{productView="table";renderProducts();});
}
function productCard(p){
  const c=productCalc(p);
  return `<article class="product-card"><div class="product-image"><div class="card-badges"><span class="badge ${recClass(c.recommendation)}">${esc(c.recommendation)}</span><span class="badge badge-navy">${esc(c.provider)}</span></div>${imageHTML(p)}</div>
    <div class="product-body"><div class="product-family">${esc(p.family||p.segment)}</div><div class="product-title">${esc(p.name)}</div><div class="product-model">${esc(p.model||p.type||"")}</div>
      <div class="price-box">
        <div class="price-row"><span>Precio sugerido con IVA</span><strong>${money(c.sale)}</strong></div>
        <div class="price-row"><span>Costo proveedor con IVA</span><strong>${money(c.grossCost)}</strong></div>
        <div class="price-row"><span>Competencia aplicable</span><strong>${money(c.competition)}</strong></div>
        <div class="margin-line"><span class="badge ${marginClass(c.margin)}">${esc(c.provider)}</span><div class="margin-value">${pct(c.margin)}</div></div>
      </div>
      <div class="card-actions"><button class="btn" data-action="open-product" data-id="${esc(p.id)}">Detalles</button><button class="btn btn-primary" data-action="edit-product" data-id="${esc(p.id)}">Editar</button></div>
    </div></article>`;
}
function productTable(list){
  return `<div class="table-wrap"><table><thead><tr><th>Producto</th><th>Proveedor</th><th>Costo neto</th><th>Costo con IVA</th><th>Competencia</th><th>Venta sugerida</th><th>Utilidad caja</th><th>Margen</th><th>Estado</th><th></th></tr></thead><tbody>
    ${list.map(p=>{const c=productCalc(p);return `<tr><td><div class="cell-title">${esc(p.name)}</div><div class="cell-sub">${esc(p.segment)} · ${esc(p.family||"")}</div></td><td>${esc(c.provider)}</td><td>${money(c.netCost)}</td><td>${money(c.grossCost)}</td><td>${money(c.competition)}</td><td>${money(c.sale)}</td><td>${money(c.cashProfit)}</td><td>${pct(c.margin)}</td><td><span class="badge ${recClass(c.recommendation)}">${esc(c.recommendation)}</span></td><td><button class="btn" data-action="edit-product" data-id="${esc(p.id)}">Editar</button></td></tr>`}).join("")}
  </tbody></table></div>`;
}
function openProduct(id){
  const p=getProduct(id);if(!p)return;const c=productCalc(p);
  openModal(p.name,`<div class="detail-hero"><div class="detail-image">${imageHTML(p)}</div><div><div class="summary-strip"><span class="badge badge-navy">${esc(p.segment)}</span><span class="badge ${recClass(c.recommendation)}">${esc(c.recommendation)}</span><span class="badge ${priceStatusClass(p.priceState)}">${esc(p.priceState||"")}</span></div><h3 style="font-size:25px;margin:12px 0 5px">${esc(p.name)}</h3><p style="color:var(--muted);margin:0">${esc(p.model||p.type||"")}</p>
    <div class="detail-prices"><div class="metric"><small>Venta sugerida con IVA</small><strong>${money(c.sale)}</strong></div><div class="metric"><small>Costo con IVA</small><strong>${money(c.grossCost)}</strong></div><div class="metric"><small>Margen económico</small><strong>${pct(c.margin)}</strong></div></div></div></div>
    <div class="panel" style="box-shadow:none;margin-top:15px"><div class="mini-grid">
      <div class="spec-row"><label>Proveedor elegido</label><div>${esc(c.provider)}</div></div>
      <div class="spec-row"><label>Costo neto</label><div>${money(c.netCost)}</div></div>
      <div class="spec-row"><label>PowerMe neto</label><div>${money(p.powermeCostNet)}</div></div>
      <div class="spec-row"><label>Solarama USD</label><div>${p.solaramaCostUsd?`US$${num(p.solaramaCostUsd).toFixed(2)} · ${money(c.solaramaMxn)}`:"—"}</div></div>
      <div class="spec-row"><label>Piso activo</label><div>${money(p.activeMarketFloorGross)}</div></div>
      <div class="spec-row"><label>Promoción agotada</label><div>${money(p.soldPromotionFloorGross)}</div></div>
      <div class="spec-row"><label>Precio público proveedor</label><div>${money(p.powermePublicGross)}</div></div>
      <div class="spec-row"><label>Competencia aplicable</label><div>${money(c.competition)}</div></div>
      <div class="spec-row"><label>Costo total de caja</label><div>${money(c.cashCost)}</div></div>
      <div class="spec-row"><label>Utilidad de caja</label><div>${money(c.cashProfit)}</div></div>
      <div class="spec-row"><label>Comisión</label><div>${pct(c.feeRate)} · ${money(c.fee)}</div></div>
      <div class="spec-row"><label>Publicidad</label><div>${pct(c.adRate)} · ${money(c.advertising)}</div></div>
    </div>
    <div class="spec-row"><label>Referencia</label><div>${esc(p.marketReferenceType||"—")}</div></div>
    <div class="spec-row"><label>Notas</label><div>${esc([p.notes,p.commercialNotes].filter(Boolean).join(" | ")||"Sin notas")}</div></div>
    <div class="spec-row"><label>Mercado</label><div>${sourceLink(p.marketSource)}</div></div>
    <div class="spec-row"><label>Producto</label><div>${sourceLink(p.url)}</div></div>
    <div class="spec-row"><label>Fuente técnica</label><div>${sourceLink(p.techSource)}</div></div></div>
    <div class="actions" style="margin-top:15px"><button class="btn btn-primary" data-action="edit-product" data-id="${esc(p.id)}">Editar costos y precio</button></div>`);
}
function editProduct(id){
  const p=getProduct(id);if(!p)return;const c=productCalc(p);
  openModal("Editar producto",`<div class="modal-grid">
    <div class="field"><label>PowerMe sin IVA</label><input id="epPowerme" class="control" type="number" min="0" step=".01" value="${p.powermeCostNet??""}"></div>
    <div class="field"><label>Solarama USD sin IVA</label><input id="epSolarama" class="control" type="number" min="0" step=".01" value="${p.solaramaCostUsd??""}"></div>
    <div class="field"><label>Proveedor forzado</label><select id="epOverride" class="control"><option value="">Automático</option><option ${p.providerOverride==="PowerMe"?"selected":""}>PowerMe</option><option ${p.providerOverride==="Solarama"?"selected":""}>Solarama</option></select></div>
    <div class="field"><label>Precio sugerido con IVA</label><input id="epSale" class="control" type="number" min="0" step=".01" value="${p.suggestedSaleGross??""}"></div>
    <div class="field"><label>Piso activo con IVA</label><input id="epActiveFloor" class="control" type="number" min="0" step=".01" value="${p.activeMarketFloorGross??""}"></div>
    <div class="field"><label>Promoción agotada con IVA</label><input id="epSoldFloor" class="control" type="number" min="0" step=".01" value="${p.soldPromotionFloorGross??""}"></div>
    <div class="field"><label>Precio público proveedor con IVA</label><input id="epProviderPublic" class="control" type="number" min="0" step=".01" value="${p.powermePublicGross??""}"></div>
    <div class="field"><label>Referencia normal con IVA</label><input id="epNormalRef" class="control" type="number" min="0" step=".01" value="${p.normalMarketReferenceGross??""}"></div>
    <div class="field"><label>Envío</label><input id="epShipping" class="control" type="number" min="0" step=".01" value="${p.shippingGross??0}"></div>
    <div class="field"><label>Seguro / logística</label><input id="epInsurance" class="control" type="number" min="0" step=".01" value="${p.insuranceGross??0}"></div>
    <div class="field"><label>Comisión de cobro</label><input id="epFee" class="control" type="number" min="0" step=".001" value="${p.paymentFeeRate??state.config.paymentFee}"><div class="input-help">Ejemplo: 0.035 equivale a 3.5%.</div></div>
    <div class="field"><label>Publicidad</label><input id="epAds" class="control" type="number" min="0" step=".001" value="${p.advertisingRate??state.config.advertising}"></div>
    <div class="field"><label>Otros costos</label><input id="epOther" class="control" type="number" min="0" step=".01" value="${p.otherCostsGross??0}"></div>
    <div class="field"><label>Activo</label><select id="epActive" class="control"><option ${p.active==="Sí"?"selected":""}>Sí</option><option ${p.active==="No"?"selected":""}>No</option></select></div>
    <div class="field"><label>Apto para paquetes</label><select id="epPackage" class="control"><option ${p.packageEligible==="Sí"?"selected":""}>Sí</option><option ${p.packageEligible!=="Sí"?"selected":""}>No</option></select></div>
    <div class="field full-span"><label>Notas comerciales</label><textarea id="epNotes" class="control" rows="4">${esc(p.commercialNotes||"")}</textarea></div>
    <div class="full-span ${c.recommendation==="NO COMPETIR"?"danger-box":"success-box"}"><b>Resultado actual:</b> ${esc(c.provider)} · costo con IVA ${money(c.grossCost)} · margen ${pct(c.margin)} · ${esc(c.recommendation)}</div>
  </div><div class="actions" style="margin-top:16px"><button class="btn btn-primary" data-action="save-product" data-id="${esc(id)}">Guardar cambios</button><button class="btn" onclick="closeModal()">Cancelar</button></div>`);
}
function fieldNum(id){const el=document.getElementById(id);return el&&el.value!==""?num(el.value):null;}
function saveProductEdit(id){
  const p=getProduct(id);if(!p)return;
  p.powermeCostNet=fieldNum("epPowerme");p.solaramaCostUsd=fieldNum("epSolarama");p.providerOverride=document.getElementById("epOverride").value;
  p.suggestedSaleGross=fieldNum("epSale");p.activeMarketFloorGross=fieldNum("epActiveFloor");p.soldPromotionFloorGross=fieldNum("epSoldFloor");
  p.powermePublicGross=fieldNum("epProviderPublic");p.normalMarketReferenceGross=fieldNum("epNormalRef");
  p.shippingGross=Math.max(0,num(document.getElementById("epShipping").value));p.insuranceGross=Math.max(0,num(document.getElementById("epInsurance").value));
  p.paymentFeeRate=Math.max(0,num(document.getElementById("epFee").value));p.advertisingRate=Math.max(0,num(document.getElementById("epAds").value));
  p.otherCostsGross=Math.max(0,num(document.getElementById("epOther").value));p.active=document.getElementById("epActive").value;
  p.packageEligible=document.getElementById("epPackage").value;p.commercialNotes=document.getElementById("epNotes").value.trim();
  closeModal();saveState("Producto actualizado");
}

function renderPackages(){
  const q=packageQuery.toLowerCase();
  const list=state.packages.filter(p=>p.active!=="No"&&(!q||[p.name,p.segment,p.useCase,p.notes,...(p.components||[]).map(x=>x.name)].join(" ").toLowerCase().includes(q)));
  document.getElementById("view-packages").innerHTML=`
    <div class="page-head"><div><h1>Paquetes</h1><p>Costos del proveedor más barato, combos directos y margen después de gastos.</p></div><div class="actions"><button class="btn" data-action="not-recommended">No recomendados</button><button class="btn" onclick="exportPackagesCSV()">Exportar CSV</button></div></div>
    <div class="filters" style="grid-template-columns:1fr"><input id="pkgSearch" class="control" placeholder="Buscar paquete..." value="${esc(packageQuery)}"></div>
    <div class="pkg-grid">${list.map(packageCard).join("")}</div>`;
  document.getElementById("pkgSearch")?.addEventListener("input",e=>{packageQuery=e.target.value;renderPackages();});
}
function packageCard(pkg){
  const c=packageCalc(pkg);
  return `<article class="pkg-card"><div class="pkg-head"><div><div class="product-family">${esc(pkg.segment)}</div><div class="pkg-title">${esc(pkg.name)}</div></div><span class="badge ${packageStatusClass(c.status)}">${esc(c.status)}</span></div>
    <div class="pkg-use">${esc(pkg.useCase||"")}</div><div class="component-list">${(pkg.components||[]).map(x=>{const p=getProduct(x.productId);return `<div class="component"><span>${esc(p?.name||x.name)}</span><b>× ${num(x.qty)}</b></div>`}).join("")}</div>
    <div class="pkg-numbers"><div class="metric"><small>Precio con IVA</small><strong>${money(c.sale)}</strong></div><div class="metric"><small>Costo total</small><strong>${money(c.totalCost)}</strong></div><div class="metric"><small>Utilidad</small><strong>${money(c.profit)}</strong></div><div class="metric"><small>Margen</small><strong>${pct(c.margin)}</strong></div></div>
    <div class="market-note">${esc(pkg.marketNote||"")}${pkg.directComboGross?`<br>Combo directo: ${money(pkg.directComboGross)} · ${esc(pkg.directComboStatus||"")}`:""}</div>
    <div class="pkg-footer"><button class="btn" data-action="open-package" data-id="${esc(pkg.id)}">Detalles</button><button class="btn btn-primary" data-action="edit-package" data-id="${esc(pkg.id)}">Editar</button></div></article>`;
}
function openPackage(id){
  const pkg=state.packages.find(x=>x.id===id);if(!pkg)return;const c=packageCalc(pkg);
  openModal(pkg.name,`<div class="summary-strip"><span class="badge ${packageStatusClass(c.status)}">${esc(c.status)}</span><span class="badge badge-navy">${esc(pkg.specialProvider||"Costo por componentes")}</span></div>
    <p style="color:var(--muted)">${esc(pkg.useCase||"")}</p>
    <div class="component-list">${(pkg.components||[]).map(x=>{const p=getProduct(x.productId),pc=p?productCalc(p):null;return `<div class="component"><span>${esc(p?.name||x.name)}</span><b>${num(x.qty)} × ${pc?money(pc.grossCost):"Pendiente"}</b></div>`}).join("")}</div>
    <div class="detail-prices"><div class="metric"><small>Venta con IVA</small><strong>${money(c.sale)}</strong></div><div class="metric"><small>Costo total caja</small><strong>${money(c.totalCost)}</strong></div><div class="metric"><small>Margen</small><strong>${pct(c.margin)}</strong></div></div>
    <div class="panel" style="box-shadow:none"><div class="mini-grid">
      <div class="spec-row"><label>Suma sugerida</label><div>${money(c.suggestedComponentsGross)}</div></div><div class="spec-row"><label>Competencia</label><div>${money(c.market)}</div></div>
      <div class="spec-row"><label>Costo neto</label><div>${money(c.costNet)}</div></div><div class="spec-row"><label>Descuento máximo</label><div>${pct(c.maxDiscount)}</div></div>
      <div class="spec-row"><label>Combo directo</label><div>${money(pkg.directComboGross)} · ${esc(pkg.directComboStatus||"—")}</div></div><div class="spec-row"><label>Utilidad</label><div>${money(c.profit)}</div></div>
    </div><div class="spec-row"><label>Notas</label><div>${esc([pkg.notes,pkg.marketNote].filter(Boolean).join(" | ")||"—")}</div></div></div>
    <div class="actions" style="margin-top:15px"><button class="btn btn-primary" data-action="edit-package" data-id="${esc(id)}">Editar paquete</button></div>`);
}
function editPackage(id){
  const pkg=state.packages.find(x=>x.id===id);if(!pkg)return;const c=packageCalc(pkg);
  openModal("Editar paquete",`<div class="modal-grid">
    <div class="field"><label>Precio de venta con IVA</label><input id="pkSale" class="control" type="number" min="0" step=".01" value="${pkg.suggestedSaleGross??""}"></div>
    <div class="field"><label>Envío</label><input id="pkShipping" class="control" type="number" min="0" step=".01" value="${pkg.shippingGross??0}"></div>
    <div class="field"><label>Descuento</label><input id="pkDiscount" class="control" type="number" min="0" max=".95" step=".001" value="${pkg.discount??0}"></div>
    <div class="field"><label>Costo especial sin IVA</label><input id="pkSpecial" class="control" type="number" min="0" step=".01" value="${pkg.specialCostNet??""}"></div>
    <div class="field"><label>Proveedor especial</label><input id="pkProvider" class="control" value="${esc(pkg.specialProvider||"")}"></div>
    <div class="field"><label>Combo directo con IVA</label><input id="pkDirect" class="control" type="number" min="0" step=".01" value="${pkg.directComboGross??""}"></div>
    <div class="field"><label>Estado del combo</label><input id="pkDirectStatus" class="control" value="${esc(pkg.directComboStatus||"")}"></div>
    <div class="field"><label>Activo</label><select id="pkActive" class="control"><option ${pkg.active==="Sí"?"selected":""}>Sí</option><option ${pkg.active==="No"?"selected":""}>No</option></select></div>
    <div class="field full-span"><label>Notas</label><textarea id="pkNotes" class="control" rows="4">${esc(pkg.notes||"")}</textarea></div>
    <div class="full-span ${c.status==="REVISAR PRECIO"?"warning-box":"success-box"}"><b>Resultado:</b> costo total ${money(c.totalCost)} · utilidad ${money(c.profit)} · margen ${pct(c.margin)} · ${esc(c.status)}</div>
  </div><div class="actions" style="margin-top:16px"><button class="btn btn-primary" data-action="save-package" data-id="${esc(id)}">Guardar cambios</button><button class="btn" onclick="closeModal()">Cancelar</button></div>`);
}
function savePackageEdit(id){
  const pkg=state.packages.find(x=>x.id===id);if(!pkg)return;
  pkg.suggestedSaleGross=fieldNum("pkSale");pkg.shippingGross=Math.max(0,num(document.getElementById("pkShipping").value));pkg.discount=clamp(num(document.getElementById("pkDiscount").value),0,.95);
  pkg.specialCostNet=fieldNum("pkSpecial");pkg.specialProvider=document.getElementById("pkProvider").value.trim();pkg.directComboGross=fieldNum("pkDirect");
  pkg.directComboStatus=document.getElementById("pkDirectStatus").value.trim();pkg.active=document.getElementById("pkActive").value;pkg.notes=document.getElementById("pkNotes").value.trim();pkg.manualSale=true;
  closeModal();saveState("Paquete actualizado");
}
function showNotRecommended(){
  openModal("Paquetes no recomendados",(state.notRecommended||[]).map(x=>`<div class="alert" style="margin-bottom:10px"><span class="alert-dot" style="background:var(--red)"></span><div><strong>${esc(x.name||"Idea")}${x.realMargin!==null&&x.realMargin!==undefined?` · ${pct(x.realMargin)}`:""}</strong><small>${esc(x.reason||"")}<br><b>Acción:</b> ${esc(x.action||"Revisar costo y precio.")}</small></div></div>`).join("")||`<div class="empty">No hay registros.</div>`);
}

function compatibilityWarnings(items){
  const warnings=[];
  const selected=items.map(x=>({item:x,p:getProduct(x.productId)})).filter(x=>x.p);
  const stations=selected.filter(x=>x.p.type==="Estación portátil"||/estación/i.test(x.p.type||""));
  if(!stations.length)warnings.push("Añade una estación de energía para validar paneles y baterías.");
  if(stations.length>1)warnings.push("El paquete contiene más de una estación; valida que sea intencional.");
  if(stations.length===1){
    const station=stations[0].p;
    const rule=state.compatibility.find(x=>x.productId===station.id||String(x.equipment).toLowerCase()===String(station.name).toLowerCase());
    if(!rule)warnings.push(`No hay una regla de compatibilidad exacta para ${station.name}.`);
    else{
      for(const {p} of selected){
        if(p.id===station.id)continue;
        if(/panel solar/i.test(p.type||"")){
          const allowed=[rule.recommendedPanel,rule.alternativePanel].filter(Boolean).join(" ").toLowerCase();
          if(!allowed.includes(String(p.name).toLowerCase()))warnings.push(`${p.name} no aparece como panel recomendado o alternativo para ${station.name}.`);
        }
        if(/batería/i.test(p.type||"")){
          const allowed=String(rule.battery||"").toLowerCase();
          const tokens=[p.name,p.family].filter(Boolean).map(x=>String(x).toLowerCase());
          if(!tokens.some(t=>allowed.includes(t)))warnings.push(`Valida manualmente la batería ${p.name} con ${station.name}.`);
        }
      }
    }
  }
  return warnings;
}
function builderCalc(){return packageCalc({components:builderItems,discount:num(document.getElementById("builderDiscount")?.value??state.config.defaultDiscount),shippingGross:num(document.getElementById("builderShipping")?.value??state.config.defaultShipping),manualSale:false});}
function renderBuilder(){
  const opts=activeProducts().filter(p=>p.packageEligible==="Sí"&&productCalc(p).sale&&productCalc(p).netCost!==null).sort((a,b)=>a.name.localeCompare(b.name,"es"));
  document.getElementById("view-builder").innerHTML=`
    <div class="page-head"><div><h1>Constructor de paquetes</h1><p>Usa costos del proveedor ganador y valida compatibilidad técnica.</p></div></div>
    <div class="builder"><div class="panel"><div class="panel-title"><h2>Componentes</h2><span>${builderItems.length} seleccionados</span></div>
      <div class="modal-grid"><div class="field"><label>Nombre</label><input id="builderName" class="control" placeholder="Ej. Respaldo oficina"></div><div class="field"><label>Caso de uso</label><input id="builderUse" class="control" placeholder="Router, laptops, iluminación..."></div></div>
      <div class="builder-item" style="margin-top:13px"><select id="builderProduct" class="control">${opts.map(p=>`<option value="${esc(p.id)}">${esc(p.name)} · ${money(productCalc(p).sale)}</option>`).join("")}</select><input id="builderQty" class="control" type="number" min="1" value="1"><button class="btn btn-primary" onclick="addBuilderItem()">+</button></div>
      <div class="builder-list">${builderItems.map((x,i)=>{const p=getProduct(x.productId);return `<div class="builder-item"><div class="component"><span>${esc(p?.name||x.name)}</span><b>${esc(productCalc(p||{}).provider||"")}</b></div><input class="control" type="number" min="1" value="${x.qty}" onchange="updateBuilderQty(${i},this.value)"><button class="btn btn-danger" data-action="remove-builder" data-index="${i}">×</button></div>`}).join("")||`<div class="empty" style="padding:25px">Añade productos al paquete.</div>`}</div>
      <div class="modal-grid"><div class="field"><label>Descuento</label><input id="builderDiscount" class="control" type="number" min="0" max=".95" step=".001" value="${state.config.defaultDiscount}" oninput="renderBuilderSummary()"></div><div class="field"><label>Envío</label><input id="builderShipping" class="control" type="number" min="0" step=".01" value="${state.config.defaultShipping}" oninput="renderBuilderSummary()"></div></div>
      <div class="actions" style="margin-top:14px"><button class="btn btn-primary" onclick="saveCustomPackage()">Guardar paquete</button><button class="btn" onclick="builderItems=[];renderBuilder()">Limpiar</button></div>
    </div><aside id="builderSummary" class="builder-summary">${builderSummaryHTML(builderCalc())}</aside></div>`;
}
function builderSummaryHTML(c){
  const warnings=compatibilityWarnings(builderItems);
  return `<div class="product-family" style="color:var(--cyan)">Resumen</div><h2 style="margin:7px 0 15px">Paquete personalizado</h2>
    <div class="pkg-numbers"><div class="metric"><small>Suma sugerida</small><strong>${money(c.suggestedComponentsGross)}</strong></div><div class="metric"><small>Costo total</small><strong>${money(c.totalCost)}</strong></div><div class="metric"><small>Precio con IVA</small><strong>${money(c.sale)}</strong></div><div class="metric"><small>Utilidad</small><strong>${money(c.profit)}</strong></div><div class="metric"><small>Margen</small><strong>${pct(c.margin)}</strong></div><div class="metric"><small>Estado</small><strong>${esc(c.status)}</strong></div></div>
    ${warnings.length?`<div class="warning-box" style="margin-top:13px"><b>Compatibilidad:</b><br>${warnings.map(esc).join("<br>")}</div>`:`<div class="success-box" style="margin-top:13px">Sin alertas básicas de compatibilidad.</div>`}
    ${c.missing.length?`<div class="danger-box" style="margin-top:13px">Faltan precios: ${esc(c.missing.join(", "))}</div>`:""}`;
}
function renderBuilderSummary(){const el=document.getElementById("builderSummary");if(el)el.innerHTML=builderSummaryHTML(builderCalc());}
function addBuilderItem(){
  const id=document.getElementById("builderProduct")?.value,qty=Math.max(1,num(document.getElementById("builderQty")?.value));
  if(!id)return;const existing=builderItems.find(x=>x.productId===id);if(existing)existing.qty+=qty;else builderItems.push({productId:id,name:getProduct(id)?.name||id,qty});
  renderBuilder();
}
function updateBuilderQty(i,value){if(builderItems[i])builderItems[i].qty=Math.max(1,num(value));renderBuilderSummary();}
function removeBuilderItem(i){builderItems.splice(i,1);renderBuilder();}
function saveCustomPackage(){
  if(!builderItems.length)return toast("Añade componentes");
  const name=document.getElementById("builderName").value.trim()||"Paquete personalizado";
  const pkg={id:"CUSTOM-"+Date.now(),active:"Sí",segment:"Personalizado",name,useCase:document.getElementById("builderUse").value.trim(),components:clone(builderItems),discount:clamp(num(document.getElementById("builderDiscount").value),0,.95),shippingGross:Math.max(0,num(document.getElementById("builderShipping").value)),suggestedSaleGross:null,specialCostNet:null,specialProvider:"",directComboGross:null,directComboStatus:"",confidence:"Por validar",notes:"Creado desde la interfaz; revisar compatibilidad técnica.",manualSale:false};
  state.packages.push(pkg);builderItems=[];saveState("Paquete personalizado creado",true);document.querySelector('[data-view="packages"]').click();
}

function renderCompatibility(query=""){
  const q=String(query||"").toLowerCase();
  const list=state.compatibility.filter(x=>!q||[x.equipment,x.family,x.recommendedPanel,x.alternativePanel,x.battery,x.accessory,x.notes].join(" ").toLowerCase().includes(q));
  document.getElementById("view-compatibility").innerHTML=`
    <div class="page-head"><div><h1>Compatibilidad</h1><p>Paneles, baterías y accesorios por equipo.</p></div></div>
    <div class="filters" style="grid-template-columns:1fr"><input id="compatSearch" class="control" placeholder="Buscar equipo, panel o batería..." value="${esc(query)}"></div>
    ${list.length?`<div class="compat-grid">${list.map(x=>`<article class="compat-card"><div class="compat-top"><div><div class="product-family">${esc(x.family||"")}</div><div class="compat-name">${esc(x.equipment)}</div></div><span class="badge ${x.confidence==="Confirmado"?"badge-green":x.confidence==="Pendiente"?"badge-red":"badge-yellow"}">${esc(x.confidence||"")}</span></div>
      <div class="spec-row"><label>Capacidad</label><div>${x.capacityWh?`${num(x.capacityWh)} Wh`:"—"}</div></div><div class="spec-row"><label>Salida AC</label><div>${x.acOutputW?`${num(x.acOutputW)} W`:"—"}</div></div>
      <div class="spec-row"><label>Solar máximo</label><div>${x.solarMaxW?`${num(x.solarMaxW)} W`:"Pendiente"}</div></div><div class="spec-row"><label>Panel ideal</label><div>${esc(x.recommendedPanel||"—")}</div></div>
      <div class="spec-row"><label>Alternativa</label><div>${esc(x.alternativePanel||"—")}</div></div><div class="spec-row"><label>Batería</label><div>${esc(x.battery||"—")}</div></div>
      <div class="spec-row"><label>Accesorio</label><div>${esc(x.accessory||"—")}</div></div><div class="spec-row"><label>Notas</label><div>${esc(x.notes||"—")}</div></div>
      <div class="spec-row"><label>Fuente</label><div>${sourceLink(x.techSource)}</div></div></article>`).join("")}</div>`:`<div class="empty">No hay resultados.</div>`}`;
  document.getElementById("compatSearch")?.addEventListener("input",e=>renderCompatibility(e.target.value));
}

function renderProjects(){
  const names=unique(state.projects.map(x=>x.project));if(!projectName||!names.includes(projectName))projectName=names[0]||"";
  const rows=state.projects.filter(x=>x.project===projectName),totals=projectTotals(rows);
  document.getElementById("view-projects").innerHTML=`
    <div class="page-head"><div><h1>Proyectos especiales</h1><p>ATESS, OCEAN y DELTA Pro Ultra requieren diseño, instalación y validación individual.</p></div></div>
    <div class="project-tabs">${names.map(n=>`<button class="project-tab ${n===projectName?"active":""}" data-action="project-tab" data-name="${esc(n)}">${esc(n)}</button>`).join("")}</div>
    <div class="project-layout"><div class="panel"><div class="panel-title"><h2>${esc(projectName)}</h2><span>Precios unitarios sin IVA</span></div>
      ${rows.map(r=>{const c=projectRowCalc(r);return `<div class="project-row" style="grid-template-columns:1fr 70px 125px 125px"><div><strong>${esc(r.component)}</strong><small>${esc(r.notes||"")} · ${esc(c.provider)}</small></div><input class="control" type="number" min="0" value="${r.qty??0}" data-project-id="${esc(r.id)}" data-field="qty"><input class="control money-input" type="number" min="0" step=".01" value="${r.publicUnitNet??""}" placeholder="Precio cliente" data-project-id="${esc(r.id)}" data-field="publicUnitNet"><input class="control money-input" type="number" min="0" step=".01" value="${r.powermeCostNet??""}" placeholder="PowerMe" data-project-id="${esc(r.id)}" data-field="powermeCostNet"></div>`}).join("")}
    </div><aside class="project-summary"><div class="product-family" style="color:var(--cyan)">Resumen del proyecto</div><h2 style="margin:7px 0 16px">${esc(projectName)}</h2><div class="pkg-numbers"><div class="metric"><small>Cliente sin IVA</small><strong>${money(totals.publicNet)}</strong></div><div class="metric"><small>Cliente con IVA</small><strong>${money(totals.publicGross)}</strong></div><div class="metric"><small>Costo neto</small><strong>${money(totals.costNet)}</strong></div><div class="metric"><small>Desembolso con IVA</small><strong>${money(totals.grossCost)}</strong></div><div class="metric"><small>Utilidad neta</small><strong>${money(totals.profitNet)}</strong></div><div class="metric"><small>Margen</small><strong>${pct(totals.margin)}</strong></div></div><p style="color:#afbed7;font-size:11px;line-height:1.5;margin-top:16px">No incluye ingeniería, cableado, protecciones, permisos, viáticos, instalación ni envío.</p></aside></div>`;
}
function updateProjectField(id,field,value){
  const r=state.projects.find(x=>x.id===id);if(!r)return;
  if(["qty","publicUnitNet","powermeCostNet","solaramaCostUsd"].includes(field))r[field]=value===""?null:Math.max(0,num(value));else r[field]=value;
  saveState("Proyecto actualizado");
}

function configItem(label,key,value,help,type){
  return `<div class="config-item"><label>${esc(label)}</label><p>${esc(help)}</p><input id="cfg-${esc(key)}" class="control" type="number" min="0" step="${type==="percent"?".001":".01"}" value="${value}"></div>`;
}
function renderConfig(){
  const c=state.config;
  document.getElementById("view-config").innerHTML=`
    <div class="page-head"><div><h1>Configuración</h1><p>Todos estos parámetros recalculan la aplicación.</p></div><div class="actions"><button class="btn btn-danger" onclick="resetState()">Restaurar base maestra</button></div></div>
    <div class="config-grid">
      ${configItem("IVA","vat",c.vat,"Ej. 0.16 equivale a 16%.","percent")}
      ${configItem("Margen objetivo","targetMargin",c.targetMargin,"Objetivo para descuentos de paquetes.","percent")}
      ${configItem("Margen mínimo para publicidad","minMarginForAds",c.minMarginForAds,"A partir de este margen se clasifica como PUBLICAR.","percent")}
      ${configItem("Margen de control","controlMargin",c.controlMargin,"Clasifica PUBLICAR CON CONTROL.","percent")}
      ${configItem("Margen mínimo bajo pedido","minOrderMargin",c.minOrderMargin,"Debajo se marca NO ANUNCIAR.","percent")}
      ${configItem("Descuento predeterminado","defaultDiscount",c.defaultDiscount,"Descuento inicial del constructor.","percent")}
      ${configItem("Envío predeterminado","defaultShipping",c.defaultShipping,"Se usa en productos/paquetes nuevos.","money")}
      ${configItem("Seguro / logística","insurance",c.insurance,"Reserva fija por operación.","money")}
      ${configItem("Comisión de cobro","paymentFee",c.paymentFee,"Porcentaje sobre la venta con IVA.","percent")}
      ${configItem("Publicidad","advertising",c.advertising,"Porcentaje de adquisición sobre la venta.","percent")}
      ${configItem("Otros costos","otherCosts",c.otherCosts,"Embalaje, maniobras u otros.","money")}
      ${configItem("Tipo de cambio USD/MXN","exchangeRate",c.exchangeRate,"Convierte los costos de Solarama.","money")}
      ${configItem("Redondeo de paquetes","rounding",c.rounding,"Múltiplo del precio recomendado.","money")}
    </div>
    <div class="panel" style="margin-top:16px"><div class="panel-title"><h2>Base y respaldo</h2></div><div class="actions"><button class="btn btn-primary" onclick="saveConfig()">Guardar configuración</button><button class="btn" onclick="exportJSON()">Exportar JSON</button><button class="btn" onclick="document.getElementById('importFile').click()">Importar JSON</button></div>
    <p style="color:var(--muted);font-size:12px">Fuente: ${esc(state.sourceWorkbook)} · versión ${esc(state.dataVersion)}. Los cambios se guardan en este navegador. La importación acepta únicamente esta estructura maestra.</p></div>`;
}
function saveConfig(){
  const keys=["vat","targetMargin","minMarginForAds","controlMargin","minOrderMargin","defaultDiscount","defaultShipping","insurance","paymentFee","advertising","otherCosts","exchangeRate","rounding"];
  keys.forEach(k=>state.config[k]=Math.max(0,num(document.getElementById("cfg-"+k).value)));
  saveState("Configuración guardada",true);
}

function openModal(title,body){document.getElementById("modalTitle").textContent=title;document.getElementById("modalBody").innerHTML=body;document.getElementById("modal").classList.add("open");}
function closeModal(){document.getElementById("modal").classList.remove("open");}
function closeModalBackdrop(e){if(e.target.id==="modal")closeModal();}
function download(filename,content,type="text/plain"){const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([content],{type}));a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);}
function exportJSON(){download("catalogo_comercial_maestro.json",JSON.stringify(state,null,2),"application/json");toast("JSON exportado");}
function importJSON(event){
  const file=event.target.files[0];if(!file)return;
  const reader=new FileReader();reader.onload=()=>{try{const parsed=validateState(JSON.parse(reader.result));if(parsed.dataVersion!==DATA_VERSION&&!confirm("El archivo corresponde a otra versión de datos. ¿Importarlo de todos modos?"))return;state=parsed;saveState("Base importada correctamente",true);}catch(e){alert("El archivo no tiene la estructura maestra correcta: "+e.message);}};
  reader.readAsText(file);event.target.value="";
}
function safeCsvValue(v){let s=String(v??"");if(/^[=+\-@]/.test(s))s="'"+s;return s;}
function csvCell(v){return `"${safeCsvValue(v).replace(/"/g,'""')}"`;}
function exportProductsCSV(){
  const headers=["ID","Producto","Segmento","Proveedor","PowerMe neto","Solarama USD","Costo neto elegido","Costo con IVA","Competencia","Precio sugerido","Utilidad caja","Margen económico","Recomendación","Envío","Fuente mercado"];
  const rows=state.products.map(p=>{const c=productCalc(p);return[p.id,p.name,p.segment,c.provider,p.powermeCostNet,p.solaramaCostUsd,c.netCost,c.grossCost,c.competition,c.sale,c.cashProfit,c.margin,c.recommendation,c.shipping,p.marketSource];});
  download("catalogo_maestro_productos.csv","\ufeff"+[headers,...rows].map(r=>r.map(csvCell).join(",")).join("\n"),"text/csv;charset=utf-8");toast("CSV de productos exportado");
}
function exportPackagesCSV(){
  const headers=["ID","Paquete","Componentes","Precio con IVA","Costo total","Utilidad","Margen","Competencia","Combo directo","Estado"];
  const rows=state.packages.map(p=>{const c=packageCalc(p);return[p.id,p.name,(p.components||[]).map(x=>`${x.qty} x ${getProduct(x.productId)?.name||x.name}`).join(" | "),c.sale,c.totalCost,c.profit,c.margin,c.market,p.directComboGross,c.status];});
  download("catalogo_maestro_paquetes.csv","\ufeff"+[headers,...rows].map(r=>r.map(csvCell).join(",")).join("\n"),"text/csv;charset=utf-8");toast("CSV de paquetes exportado");
}

renderAll();
