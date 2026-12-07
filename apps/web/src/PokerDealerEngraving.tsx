import { useId } from 'react';

export function PokerDealerEngraving() {
  const carving = useId();
  return <svg className="poker-dealer-engraving" viewBox="0 0 100 100" aria-hidden="true">
    <defs>
      <filter id={carving} filterUnits="userSpaceOnUse" x="0" y="0" width="100" height="100" colorInterpolationFilters="sRGB">
        <feOffset in="SourceAlpha" dy="3.5" result="topOffset" />
        <feOffset in="SourceAlpha" dy="-3.5" result="bottomOffset" />
        <feComposite in="SourceAlpha" in2="topOffset" operator="out" result="topEdge" />
        <feComposite in="SourceAlpha" in2="bottomOffset" operator="out" result="bottomEdge" />
        <feFlood floodColor="#6a5338" floodOpacity=".95" result="shadowInk" />
        <feComposite in="shadowInk" in2="topEdge" operator="in" result="shadow" />
        <feFlood floodColor="#fff9eb" floodOpacity=".83" result="lightInk" />
        <feComposite in="lightInk" in2="bottomEdge" operator="in" result="highlight" />
        <feMerge>
          <feMergeNode in="SourceGraphic" />
          <feMergeNode in="shadow" />
          <feMergeNode in="highlight" />
        </feMerge>
      </filter>
    </defs>
    {/* Optically center the Noto Serif SC glyph within the circular face. */}
    <text x="50" y="45" textAnchor="middle" dominantBaseline="central" filter={`url(#${carving})`}>庄</text>
  </svg>;
}
