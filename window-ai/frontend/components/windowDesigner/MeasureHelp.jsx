'use client';
// Copied from the website (Betterview components/guides/MeasureHelp.jsx) by utils/sync_window_designer.py. Do not edit by hand.
import { useState } from 'react';
import { ChevronDown, ChevronUp, Ruler } from './icons';

// "How to measure", beside the opening size boxes: a drawing with the arrows and a few short steps. We take the old
// frame out too, so on a brick or stone house the opening is brick to brick (the gap the old frame sits in); on
// siding or stucco it is the outside of the old frame, without the trim.
const INK = '#0a5f96';

function Arrow({ x1, y1, x2, y2 }) {
  const across = y1 === y2, t = 3.2;
  const tip = (x, y, dir) => (across
    ? `M${x} ${y} l${dir * 6} ${-t} v${t * 2}z`
    : `M${x} ${y} l${-t} ${dir * 6} h${t * 2}z`);
  return (
    <g>
      <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={INK} strokeWidth="1.6" />
      <path d={`${tip(x1, y1, 1)} ${tip(x2, y2, -1)}`} fill={INK} />
    </g>
  );
}
const Dash = (props) => <line {...props} stroke={INK} strokeWidth="1" strokeDasharray="3 2.5" />;
const Label = ({ children, ...props }) => <text {...props} fontSize="10" fontWeight="700" fill={INK} fontFamily="inherit">{children}</text>;
const Small = ({ children, ...props }) => <text {...props} fontSize="8.5" fill="#4d6577" fontFamily="inherit">{children}</text>;
const Bricks = () => (
  <defs>
    <pattern id="measure-bricks" width="20" height="10" patternUnits="userSpaceOnUse">
      <rect width="20" height="10" fill="#c98b6b" />
      <path d="M0 0.5H20M0 5.5H20M10 0.5V5.5M0.5 5.5V10" stroke="#ecdcd0" strokeWidth="1" />
    </pattern>
  </defs>
);

function DoorPicture() {
  return (
    <svg viewBox="0 0 250 224" className="h-auto w-full max-w-[17rem]" role="img" aria-label="On a brick house, measure the door opening from brick to brick across, and from the bottom of the sill up to the brick at the top">
      <Bricks />
      <rect x="0" y="0" width="250" height="224" rx="10" fill="#f7fafc" />
      <rect x="30" y="8" width="172" height="183" fill="url(#measure-bricks)" />
      <rect x="60" y="28" width="110" height="163" fill="#2f3b44" />
      <Small x="2" y="104">Brick</Small>
      <line x1="25" y1="101" x2="40" y2="101" stroke="#4d6577" strokeWidth="0.8" />
      {/* The old frame, the door and the sill, inside the brick opening */}
      <path d="M62 30 H168 V186 H162 V36 H68 V186 H62 Z" fill="#33526a" />
      <rect x="68" y="36" width="94" height="150" fill="#b08a5e" />
      <rect x="77" y="48" width="76" height="57" rx="1.5" fill="none" stroke="#8d6a43" strokeWidth="1.2" />
      <rect x="77" y="115" width="76" height="60" rx="1.5" fill="none" stroke="#8d6a43" strokeWidth="1.2" />
      <rect x="148" y="106" width="4" height="14" rx="1.5" fill="#1d2b36" />
      <rect x="60" y="186" width="110" height="5" fill="#5d7486" />
      <rect x="22" y="191" width="188" height="7" fill="#c9ced3" />
      {/* Width: brick to brick */}
      <Dash x1="60" y1="191" x2="60" y2="210" />
      <Dash x1="170" y1="191" x2="170" y2="210" />
      <Arrow x1={60} y1={207} x2={170} y2={207} />
      <Label x="115" y="221" textAnchor="middle">Width, brick to brick</Label>
      {/* Height: bottom of the sill up to the brick at the top */}
      <Dash x1="170" y1="28" x2="220" y2="28" />
      <Dash x1="170" y1="191" x2="220" y2="191" />
      <Arrow x1={216} y1={28} x2={216} y2={191} />
      <Label x="0" y="0" textAnchor="middle" transform="translate(234 110) rotate(-90)">Height</Label>
    </svg>
  );
}

function WindowPicture() {
  return (
    <svg viewBox="0 0 250 224" className="h-auto w-full max-w-[17rem]" role="img" aria-label="On a brick house, measure the window opening from brick to brick across, and from the sill up to the brick at the top">
      <Bricks />
      <rect x="0" y="0" width="250" height="224" rx="10" fill="#f7fafc" />
      <rect x="24" y="8" width="178" height="180" fill="url(#measure-bricks)" />
      <rect x="56" y="26" width="114" height="144" fill="#2f3b44" />
      <Small x="2" y="100">Brick</Small>
      <line x1="21" y1="97" x2="36" y2="97" stroke="#4d6577" strokeWidth="0.8" />
      {/* The old window inside the brick opening, on its sill */}
      <rect x="58" y="28" width="110" height="142" fill="#eaf3f9" stroke="#33526a" strokeWidth="4" />
      <line x1="113" y1="30" x2="113" y2="168" stroke="#33526a" strokeWidth="3" />
      <rect x="48" y="170" width="130" height="8" fill="#d9d4cc" />
      <Small x="182" y="200">Sill</Small>
      {/* Width: brick to brick */}
      <Dash x1="56" y1="178" x2="56" y2="210" />
      <Dash x1="170" y1="178" x2="170" y2="210" />
      <Arrow x1={56} y1={207} x2={170} y2={207} />
      <Label x="113" y="221" textAnchor="middle">Width, brick to brick</Label>
      {/* Height: the sill up to the brick at the top */}
      <Dash x1="170" y1="26" x2="220" y2="26" />
      <Dash x1="178" y1="170" x2="220" y2="170" />
      <Arrow x1={216} y1={26} x2={216} y2={170} />
      <Label x="0" y="0" textAnchor="middle" transform="translate(234 98) rotate(-90)">Height</Label>
    </svg>
  );
}

const STEPS = {
  door: [
    ['Brick or stone house', 'Measure brick to brick: across the gap the old door frame sits in, and from the bottom of the sill up to the brick at the top. We take the old frame out too, so the new one fills that gap.'],
    ['Siding or stucco', 'Measure across the outside of the old frame, and from the bottom of the sill to the top of the frame. Leave out the trim.'],
    ['Glass beside it, or two doors?', 'Measure the whole entrance the same way.'],
    ['In inches', 'A close number is fine. We measure again before anything is ordered.'],
  ],
  window: [
    ['Brick or stone house', 'From outside, measure brick to brick across the gap the window sits in, and from the sill up to the brick at the top. We take the old frame out too.'],
    ['Siding or stucco', 'Measure across the outside of the old frame, and from the sill to the top of the frame.'],
    ['Measure in two or three places', 'Openings are rarely square. Use the smallest number.'],
    ['Can’t reach it?', 'Upstairs windows: a close guess is fine. We measure every window again before anything is ordered.'],
  ],
};

/** A "How to measure" button that opens the drawing and steps below it. `kind`: 'door' or 'window'. */
export default function MeasureHelp({ kind }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#248fd0] bg-white px-3 text-[0.82rem] font-bold text-[#0a5f96] hover:bg-[#eef5fb]">
        <Ruler size={15} aria-hidden="true" />How to measure{open ? <ChevronUp size={15} aria-hidden="true" /> : <ChevronDown size={15} aria-hidden="true" />}
      </button>
      {open ? (
        <div className="mt-2 flex flex-col items-center gap-3 rounded-lg bg-white p-3">
          {kind === 'door' ? <DoorPicture /> : <WindowPicture />}
          <ol className="w-full space-y-1.5 text-[0.82rem] leading-snug text-[#4d6577]">
            {STEPS[kind].map(([title, text]) => <li key={title}><b className="text-[#08243a]">{title}{title.endsWith('?') ? '' : '.'}</b> {text}</li>)}
          </ol>
        </div>
      ) : null}
    </div>
  );
}
