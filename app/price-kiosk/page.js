'use client';
import {useEffect,useRef,useState} from 'react';
import {useRouter} from 'next/navigation';
import {listPublicProducts,syncPublicProducts,fetchSettingsCloud,cloudConfigFromHash} from '@/lib/db';
import { saleUnitPrice } from '@/lib/salePricing';
import styles from './kiosk.module.css';
export default function PriceKiosk(){
  const [code,setCode]=useState(''),[result,setResult]=useState(null),[status,setStatus]=useState('جاري تحميل الأسعار'),[currency,setCurrency]=useState('ج.م'),[full,setFull]=useState(false),[logo,setLogo]=useState('/logo.jpg'),[company,setCompany]=useState('السقا للأدوات المنزلية');
  const input=useRef(null),products=useRef([]),timer=useRef(null),busy=useRef(false);
  const router=useRouter();
  const [staff,setStaff]=useState(false); // مفتوحة من جوه البرنامج؟ نعرض زر خروج
  useEffect(()=>{setStaff(sessionStorage.getItem('saqqa_authed')==='1');},[]);
  // الشاشة قدام العملاء، فالخروج بيرجع لكلمة السر مش للبرنامج مفتوح
  async function exit(e){
    e.stopPropagation();
    ['saqqa_authed','saqqa_role','saqqa_cashier_name','saqqa_trail'].forEach(k=>sessionStorage.removeItem(k));
    try{if(document.fullscreenElement)await document.exitFullscreen();}catch{}
    router.replace('/login');
  }
  const focus=()=>input.current?.focus({preventScroll:true});
  useEffect(()=>{
    let active=true;
    cloudConfigFromHash();
    const clean=rows=>rows.map(p=>({code:String(p.code??''),barcode:String(p.barcode??''),p}));
    products.current=clean(listPublicProducts());
    async function refresh(){
      if(busy.current)return;busy.current=true;
      try{const rows=await syncPublicProducts();if(!active)return;if(rows){products.current=clean(rows);setStatus('جاهز لمسح الباركود');}else setStatus(products.current.length?'غير متصل — آخر أسعار محفوظة':'الأسعار غير متاحة');}finally{busy.current=false;}
    }
    fetchSettingsCloud().then(s=>{if(!active||!s)return;if(s.currency)setCurrency(s.currency);if(s.companyName)setCompany(s.companyName);if(typeof s.logoImage==='string'&&(/^data:image\/(png|jpeg|webp);base64,/.test(s.logoImage)||s.logoImage.startsWith('/')))setLogo(s.logoImage);}).catch(()=>{});
    refresh();focus();
    const interval=setInterval(refresh,15000);
    const onFocus=()=>{if(document.visibilityState==='visible')focus();};
    const onFull=()=>setFull(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange',onFull);
    window.addEventListener('focus',onFocus);document.addEventListener('visibilitychange',onFocus);window.addEventListener('online',refresh);
    return()=>{active=false;clearInterval(interval);clearTimeout(timer.current);window.removeEventListener('focus',onFocus);document.removeEventListener('visibilitychange',onFocus);window.removeEventListener('online',refresh);document.removeEventListener('fullscreenchange',onFull);};
  },[]);
  function scan(e){
    e.preventDefault();const key=code.trim();if(!key){focus();return;}
    const byBarcode=products.current.filter(p=>p.barcode===key);
    const matches=byBarcode.length?byBarcode:products.current.filter(p=>p.code===key);
    const match=matches.length===1?matches[0]:null;
    // السعر بيتحسب وقت المسح عشان العرض يبدأ ويخلص في ميعاده من غير تحديث
    const p=match?.p,price=p?saleUnitPrice(p,'retail'):0,was=p?(Number(p.priceRetail)>0?Number(p.priceRetail):Number(p.price)):0;
    setResult(price>0?{price,was:was>price?was:0}:{error:matches.length>1?'باركود مكرر — راجع الموظف':'السعر غير متاح — راجع الموظف'});
    setCode('');focus();clearTimeout(timer.current);timer.current=setTimeout(()=>setResult(null),12000);
  }
  async function fullscreen(){try{if(!document.fullscreenElement){await document.documentElement.requestFullscreen();setFull(true);}else{await document.exitFullscreen();setFull(false);}}catch{}focus();}
  const ready=status==='جاهز لمسح الباركود';
  const displayedPrice=result?.price!=null?new Intl.NumberFormat('ar-EG',{minimumFractionDigits:2,maximumFractionDigits:2}).format(result.price):'—';
  return (
    <main dir="rtl" className={styles.kiosk} onClick={focus}>
      <header className={styles.header}>
        <svg className={styles.decorRight} viewBox="0 0 240 150" aria-hidden="true">
          <g fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <ellipse cx="65" cy="117" rx="54" ry="13"/><ellipse cx="65" cy="110" rx="49" ry="12"/><path d="M31 76h68l-10 24q-24 13-48 0z"/><ellipse cx="65" cy="76" rx="34" ry="7"/>
            <path d="M133 61h65v63h-65zM140 61v-9h51v9M150 52V26q0-12 7-12t7 12v26M172 52V20q0-10 7-10t7 10v32"/>
            <path d="M138 79h55M138 88h55M138 97h55M138 106h55"/>
          </g>
        </svg>
        <div className={styles.brand}>
          <img src={logo} onError={e=>{if(e.currentTarget.getAttribute('src')!=='/logo.jpg')setLogo('/logo.jpg');}} alt="شعار السقا" className={styles.logo}/>
          <div className={styles.brandText}>
            <div className={styles.wordmark} dir="ltr">ALSAKA</div>
            <div className={styles.company}>{company}</div>
            <div className={styles.english} dir="ltr">HOUSEWARES</div>
          </div>
        </div>
        <svg className={styles.decorLeft} viewBox="0 0 240 150" aria-hidden="true">
          <g fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M29 72h122v43q0 12-12 12H41q-12 0-12-12zM22 70h136M56 70q0-15 34-15t34 15M78 55v-8h24v8M29 83H16q-13 12 13 19M151 83h13q13 12-13 19"/>
            <path d="M179 92h42l-7 36h-28zM200 92V37M200 59q-28-4-25-27 24 2 25 27M200 73q28-4 25-28-24 3-25 28"/>
          </g>
        </svg>
        {staff&&<button className={styles.exit} type="button" title="رجوع للبرنامج (بكلمة السر)" onClick={exit}>↩ رجوع</button>}
        <button className={styles.fullscreen} type="button" aria-label={full?'خروج من ملء الشاشة':'ملء الشاشة'} title={full?'خروج من ملء الشاشة':'ملء الشاشة'} onClick={e=>{e.stopPropagation();fullscreen();}}>
          <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d={full?'M3 9h6V3m6 0v6h6M3 15h6v6m6 0v-6h6':'M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6'}/></svg>
        </button>
      </header>
      <section className={styles.panel}>
        <div className={styles.scanArea}>
          <div className={styles.eyebrow}>جهاز الاستعلام عن الأسعار</div>
          <h1 className={styles.heading}>امسح باركود الصنف</h1>
          <div className={styles.scanner} aria-hidden="true">
            <svg viewBox="0 0 160 88" width="160" height="88" fill="none">
              <path d="M24 9H9v17m127-17h15v17M9 62v17h15m127-17v17h-15" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"/>
              {[3,6,2,5,3,7,2,5,3,6,2,4,6,3,5].map((w,i)=><rect key={i} x={22+i*8} y="23" width={w} height="42" rx=".7" fill="currentColor"/>)}
            </svg>
            <span className={styles.scanline}/>
          </div>
          <div className={styles.status} data-ready={ready}><span className={styles.dot}/>{status}</div>
          <form className={styles.form} onSubmit={scan}>
            <input ref={input} autoFocus value={code} onChange={e=>setCode(e.target.value)} onBlur={()=>setTimeout(()=>{if(document.visibilityState==='visible')focus();},100)} autoComplete="off" inputMode="none" dir="ltr" aria-label="باركود الصنف" placeholder="SCAN BARCODE"/>
            <button type="submit" aria-label="عرض السعر">استعلام</button>
          </form>
        </div>
        <div className={styles.priceCard} aria-live="polite" aria-atomic="true" data-error={Boolean(result?.error)}>
          <div className={styles.priceTitle}>السعر</div>
          <div className={styles.priceBody}>
            {result?.error?<p className={styles.error}>{result.error}</p>:<div className={styles.amount}><span dir="ltr">{displayedPrice}</span>{result?.price!=null&&<span className={styles.currency}>{currency==='ج.م'?'جنيه':currency}</span>}</div>}
            {result?.was>0&&<p className={styles.hint}>🎁 عرض، بدل <s>{new Intl.NumberFormat('ar-EG',{minimumFractionDigits:2,maximumFractionDigits:2}).format(result.was)}</s></p>}
            {!result&&<p className={styles.hint}>هيظهر السعر هنا بعد مسح الباركود</p>}
          </div>
        </div>
      </section>
      <footer className={styles.footer}><span>السقا للأدوات المنزلية</span><span className={styles.footerDivider}/><span>امسح باركود أي صنف لمعرفة سعره</span></footer>
    </main>
  );
}
