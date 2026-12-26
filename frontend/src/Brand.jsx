// Branding: product mark, road-and-truck artwork, developer credit.
export const DEV = { company: 'IHA', name: 'Zulfee Mithani', email: 'Mithanizulfikar@gmail.com' };

// The company's own IHA logo (gold and black) sits on a white tile so it reads on the navy panels.
export const Logo = ({ size = 36, wide }) => (
  <span className="inline-grid place-items-center bg-white rounded-lg shadow-sm shrink-0" style={{ height: size, width: wide ? size * 1.9 : size, padding: size * 0.1 }}>
    <img src="/iha-logo.png" alt="IHA" className="max-h-full max-w-full object-contain" />
  </span>
);

export const Credit = ({ dark, className = '' }) => (
  <div className={`text-xs leading-relaxed ${dark ? 'text-slate-400' : 'text-slate-500'} ${className}`}>
    Developed by <b className={dark ? 'text-slate-200' : 'text-slate-700'}>{DEV.company}</b> · Developer: <b className={dark ? 'text-slate-200' : 'text-slate-700'}>{DEV.name}</b><br />
    <a href={`mailto:${DEV.email}`} className={`underline ${dark ? 'hover:text-white' : 'hover:text-brand-700'}`}>{DEV.email}</a>
  </div>
);

/** Highway at dusk with a container truck, a crane and a skyline. Pure SVG, no external images. */
export const RoadScene = ({ className = '', slice, style }) => (
  <svg viewBox="0 0 640 360" preserveAspectRatio={slice ? 'xMaxYMax slice' : 'xMidYMid meet'} className={className} style={style} role="img" aria-label="Truck on a highway">
    <defs>
      <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#0f2557" /><stop offset="1" stopColor="#274c9b" /></linearGradient>
      <linearGradient id="road" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#1c2a4a" /><stop offset="1" stopColor="#0b1530" /></linearGradient>
    </defs>
    <rect width="640" height="360" fill="url(#sky)" />
    <circle cx="500" cy="92" r="34" fill="#f59e0b" opacity=".9" /><circle cx="500" cy="92" r="52" fill="#f59e0b" opacity=".12" />
    {/* skyline and port crane */}
    <g fill="#1a3472"><rect x="20" y="170" width="46" height="100" /><rect x="74" y="140" width="38" height="130" /><rect x="120" y="190" width="54" height="80" /><rect x="182" y="156" width="34" height="114" /><rect x="224" y="200" width="60" height="70" /></g>
    <g stroke="#f59e0b" strokeWidth="5" fill="none" strokeLinecap="square"><path d="M360 270V120" /><path d="M420 270V120" /><path d="M340 120h150" /><path d="M360 120l30-34 30 34" strokeWidth="3" /><path d="M470 120v44" strokeWidth="2.5" /></g>
    <rect x="456" y="164" width="30" height="16" fill="#e2e8f0" />
    <g fill="#274c9b"><rect x="520" y="200" width="28" height="70" /><rect x="552" y="176" width="36" height="94" /><rect x="592" y="210" width="40" height="60" /></g>
    {/* road */}
    <path d="M0 270h640v90H0z" fill="url(#road)" /><path d="M0 270h640" stroke="#f59e0b" strokeWidth="3" />
    <g stroke="#e2e8f0" strokeWidth="4" strokeDasharray="38 30" opacity=".8"><path d="M0 318h640" /></g>
    <g stroke="#f59e0b" strokeWidth="3" opacity=".8"><path d="M0 340h640" /></g>
    {/* truck */}
    <g transform="translate(110 196)">
      <rect x="0" y="0" width="230" height="72" rx="4" fill="#e2e8f0" /><g fill="#cbd5e1"><rect x="30" y="0" width="3" height="72" /><rect x="70" y="0" width="3" height="72" /><rect x="110" y="0" width="3" height="72" /><rect x="150" y="0" width="3" height="72" /><rect x="190" y="0" width="3" height="72" /></g>
      <rect x="0" y="28" width="230" height="14" fill="#f59e0b" /><text x="115" y="39" textAnchor="middle" fontSize="11" fontWeight="700" fill="#0f2557" letterSpacing="3">IHA TMS</text>
      <rect x="-6" y="72" width="246" height="8" fill="#0b1530" />
      <path d="M240 20h52l22 28v32h-74z" fill="#f59e0b" /><path d="M262 28h26l14 18h-40z" fill="#bfdbfe" /><rect x="306" y="62" width="16" height="10" fill="#0f2557" />
      <circle cx="318" cy="56" r="4" fill="#fef3c7" /><path d="M322 56l60 -10v28z" fill="#fef3c7" opacity=".18" />
      {[30, 70, 262, 296].map((x) => <g key={x}><circle cx={x} cy="84" r="15" fill="#0b1530" /><circle cx={x} cy="84" r="7" fill="#94a3b8" /></g>)}
    </g>
  </svg>
);
