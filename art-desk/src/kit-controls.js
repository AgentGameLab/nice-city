import { viewModes } from './kit/view/views.js';

const $ = id => document.getElementById(id);
const labels = ['成片','线框','白模','反照率','扫屏'];

function draw(canvas, bytes, size) {
  const context = canvas.getContext('2d');
  const image = context.createImageData(size,size), stride=size*4;
  for(let row=0;row<size;row++)image.data.set(bytes.subarray((size-1-row)*stride,(size-row)*stride),row*stride);
  context.putImageData(image,0,0);
}

export function mountKitControls({ views, getLibrary, onChoose, onSize, onViewChange }) {
  const cuts=$('view-cuts'), radios=[];
  function setView(mode) {
    if (!viewModes.includes(mode)) return;
    views.mode=mode;cuts.hidden=mode!=='split';
    const activeIdx = viewModes.indexOf(mode);
    radios.forEach((radio,index)=>{
      const chosen=viewModes[index]===mode;radio.setAttribute('aria-checked',String(chosen));radio.tabIndex=chosen?0:-1;
    });
    onViewChange?.(mode, labels[activeIdx] || mode);
  }
  for (const [index,mode] of viewModes.entries()) {
    const radio=Object.assign(document.createElement('button'),{type:'button',textContent:labels[index]});
    radio.setAttribute('role','radio');radio.dataset.viewMode=mode;
    radio.addEventListener('click',()=>setView(mode));
    radio.addEventListener('keydown',event=>{
      const directions={ArrowLeft:-1,ArrowUp:-1,ArrowRight:1,ArrowDown:1};
      if(!Object.hasOwn(directions,event.key))return;
      event.preventDefault();const next=(index+directions[event.key]+radios.length)%radios.length;
      setView(viewModes[next]);radios[next].focus();
    });
    radios.push(radio);$('view-modes').append(radio);
  }
  views.cuts.forEach((cut,index)=>{
    const handle=Object.assign(document.createElement('button'),{type:'button',className:'view-cut'});
    const set=value=>{
      views.cuts[index]=Math.max((views.cuts[index-1]??0)+.035,Math.min((views.cuts[index+1]??1)-.035,value));
      const percent=Math.round(views.cuts[index]*100);handle.style.left=`${views.cuts[index]*100}%`;handle.setAttribute('aria-valuenow',percent);
    };
    handle.setAttribute('role','slider');handle.setAttribute('aria-label',`分屏切线 ${index+1}`);handle.setAttribute('aria-valuemin','0');handle.setAttribute('aria-valuemax','100');
    handle.addEventListener('pointerdown',event=>handle.setPointerCapture(event.pointerId));
    handle.addEventListener('pointermove',event=>{if(handle.hasPointerCapture(event.pointerId)){const rect=cuts.getBoundingClientRect();set((event.clientX-rect.left)/rect.width);}});
    handle.addEventListener('keydown',event=>{if(['ArrowLeft','ArrowRight'].includes(event.key)){event.preventDefault();set(views.cuts[index]+(event.key==='ArrowLeft'?-.01:.01));}});
    set(cut);cuts.append(handle);
  });
  setView('final');
  let populated=false;
  $('material-size').addEventListener('change',event=>onSize(Number(event.target.value)));
  function openLibrary() {
    const library=getLibrary();$('material-size').value=library.size;
    if(populated)return;
    populated=true;
    const observer=new IntersectionObserver(entries=>{
      for(const item of entries){
        if(!item.isIntersecting)continue;
        const card=item.target;observer.unobserve(card);
        const recipe=library.recipeById(card.dataset.recipe), canvas=card.querySelector('canvas');
        canvas.style.backgroundColor=recipe.color;
        try {
          const entry=library.acquire(recipe.id,256);
          try { if(entry?.data)draw(canvas,entry.data.albedo,256); }
          finally { entry?.release(); }
        } catch (error) { card.title=`${recipe.label}：${error.message}`; console.error(error); }
      }
    },{root:$('material-library')});
    for(const recipe of library.recipes){
      const card=Object.assign(document.createElement('button'),{type:'button',className:'material-card'});
      card.dataset.recipe=recipe.id;
      card.append(Object.assign(document.createElement('canvas'),{width:256,height:256}),document.createTextNode(recipe.label));
      card.addEventListener('click',()=>onChoose(recipe.id));$('material-cards').append(card);observer.observe(card);
    }
  }
  return {setView,openLibrary};
}

export function showMapCards(root, part, getLibrary) {
  let map;
  root?.traverse(mesh=>{
    if(map||!mesh.isMesh||part&&mesh.userData.partKey!==part)return;
    for(const material of Array.isArray(mesh.material)?mesh.material:[mesh.material]){
      const name=material.map?.name;
      if(name?.startsWith('kit:')){map=name.slice(4);break;}
    }
  });
  if(!map)return null;
  const library=getLibrary(),entry=library.acquire(map);
  try {
    if(!entry?.data)return null;
    const box=Object.assign(document.createElement('div'),{className:'map-cards'});
    for(const [key,label] of [['albedo','Albedo'],['normal','Normal'],['orm','ORM']]){
      const figure=document.createElement('figure'), caption=document.createElement('figcaption');
      const canvas=Object.assign(document.createElement('canvas'),{width:entry.data.size,height:entry.data.size});
      draw(canvas,entry.data[key],entry.data.size);caption.textContent=label;figure.append(canvas,caption);box.append(figure);
    }
    return box;
  } finally {entry?.release();}
}
