'use client';
import {useEffect,useRef,useState} from 'react';
import {listPublicProducts,syncPublicProducts,fetchSettingsCloud,cloudConfigFromHash} from '@/lib/db';
import {num} from '@/lib/format';
export default function PriceKiosk(){
  const [code,setCode]=useState(''),[result,setResult]=useState(null),[status,setStatus]=useState('جاري تحميل الأسعار'),[currency,setCurrency]=useState('ج.م'),[full,setFull]=useState(false);
  const input=useRef(null),products=useRef([]),lastScan=useRef(null),timer=useRef(null),busy=useRef(false);
  const focus=()=>input.current?.focus({preventScroll:true});
  useEffect(()=>{
    let active=true;
    cloudConfigFromHash();
    const clean=rows=>rows.map(p=>({code:String(p.code??''),barcode:String(p.barcode??''),price:Number(p.priceRetail)>0?Number(p.priceRetail):Number(p.price)}));
    products.current=clean(listPublicProducts());
    async function refresh(){
      if(busy.current)return;busy.current=true;
      try{const rows=await syncPublicProducts();if(!active)return;if(rows){products.current=clean(rows);setStatus('جاهز لمسح الباركود');}else setStatus(products.current.length?'غير متصل — آخر أسعار محفوظة':'الأسعار غير متاحة');}finally{busy.current=false;}
    }
    fetchSettingsCloud().then(s=>{if(active&&s?.currency)setCurrency(s.currency);}).catch(()=>{});
    refresh();focus();
    const interval=setInterval(refresh,15000);
    const onFocus=()=>{if(document.visibilityState==='visible')focus();};
    window.addEventListener('focus',onFocus);document.addEventListener('visibilitychange',onFocus);window.addEventListener('online',refresh);
    return()=>{active=false;clearInterval(interval);clearTimeout(timer.current);window.removeEventListener('focus',onFocus);document.removeEventListener('visibilitychange',onFocus);window.removeEventListener('online',refresh);};
  },[]);
  function scan(e){
    e.preventDefault();const key=code.trim();if(!key){focus();return;}
    const byBarcode=products.current.filter(p=>p.barcode===key);
    const matches=byBarcode.length?byBarcode:products.current.filter(p=>p.code===key);
    const match=matches.length===1?matches[0]:null;
    setResult(match&&Number.isFinite(match.price)&&match.price>0?{price:match.price}:{error:matches.length>1?'باركود مكرر — راجع الموظف':'السعر غير متاح — راجع الموظف'});
    setCode('');focus();clearTimeout(timer.current);timer.current=setTimeout(()=>setResult(null),12000);
  }
  async function fullscreen(){try{if(!document.fullscreenElement){await document.documentElement.requestFullscreen();setFull(true);}else{await document.exitFullscreen();setFull(false);}}catch{}focus();}
  return <main dir="rtl" style={{minHeight:'100dvh',background:'#fff',color:'#171717',display:'grid',gridTemplateRows:'auto 1fr auto',padding:'clamp(16px,4vw,48px)',textAlign:'center'}} onClick={focus}>
    <header style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}><img src="/logo.jpg" alt="السقا" style={{width:80,height:80,objectFit:'contain'}}/><button type="button" onClick={e=>{e.stopPropagation();fullscreen();}}>{full?'خروج من ملء الشاشة':'ملء الشاشة'}</button></header>
    <section style={{display:'grid',placeContent:'center',gap:20}} aria-live="polite">
      {result?.price!=null?<div style={{fontSize:'clamp(70px,18vw,220px)',fontWeight:900,lineHeight:1.15}}>{num(result.price,true)} <span style={{fontSize:'.28em'}}>{currency}</span></div>:<h1 style={{fontSize:'clamp(28px,6vw,72px)'}}>{result?.error||'امسح باركود الصنف'}</h1>}
      <form onSubmit={scan}><input ref={input} autoFocus value={code} onChange={e=>setCode(e.target.value)} onBlur={()=>setTimeout(focus,100)} autoComplete="off" inputMode="none" aria-label="باركود الصنف" placeholder="الباركود" style={{maxWidth:260,textAlign:'center'}}/></form>
    </section><footer style={{fontSize:14,color:'#666'}}>{status}</footer>
  </main>;
}