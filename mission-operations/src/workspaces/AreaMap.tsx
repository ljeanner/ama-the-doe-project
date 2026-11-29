import React from 'react';

export function AreaMap({ bbox, perimeter, compact = false }: { bbox: [number, number, number, number]; perimeter: [number, number][]; compact?: boolean }) {
  const x = (longitude: number) => 70 + (longitude - bbox[0]) / (bbox[2] - bbox[0]) * 500;
  const y = (latitude: number) => 300 - (latitude - bbox[1]) / (bbox[3] - bbox[1]) * 260;
  return <figure className={`area-map ${compact ? 'compact' : ''}`}>
    <svg viewBox="0 0 640 360" role="img" aria-label="Area of interest in Attica, Greece, with reported wildfire perimeter">
      <defs><pattern id="terrain-lines" width="38" height="25" patternUnits="userSpaceOnUse"><path d="M-5 20Q15-2 40 14" stroke="#bcc7ad" strokeWidth=".7" fill="none" /></pattern></defs>
      <rect width="640" height="360" fill="#dbe4d0" /><rect width="640" height="360" fill="url(#terrain-lines)" />
      <path d="M640 0v360H315l40-39 6-28 44-27-12-29 54-22 8-54 66-34 40-57Z" fill="#b9d1da" stroke="#93b3bd" />
      <path d="M0 292 130 260 195 196 292 175 389 112 460 53M89 0l38 90 60 81 49 189M0 88l160 37 138 60 131 15" fill="none" stroke="#f8f6df" strokeWidth="5" />
      <path d="M0 292 130 260 195 196 292 175 389 112 460 53M89 0l38 90 60 81 49 189" fill="none" stroke="#bcae8c" strokeWidth="1.2" />
      <rect x="70" y="40" width="500" height="260" fill="none" stroke="#426d72" strokeWidth="1.5" strokeDasharray="7 4" />
      <polygon points={perimeter.map(([lng, lat]) => `${x(lng)},${y(lat)}`).join(' ')} fill="#c965404a" stroke="#a45339" strokeWidth="2" />
      <circle cx="200" cy="266" r="4" fill="#475e60" /><text x="211" y="271" fill="#354d50" fontSize="12">Athens</text>
      <text x="103" y="76" fill="#4a6354" fontSize="15" fontWeight="600">ATTICA</text>
      <text x="438" y="308" fill="#65838d" fontSize="12">Aegean Sea</text>
      <rect x="18" y="319" width="276" height="26" rx="3" fill="#f3f5eae8" /><text x="29" y="336" fill="#51645b" fontSize="10">Reported perimeter · AOI boundary · WGS84</text>
      <text x="605" y="35" fill="#496063" fontSize="12">N</text><path d="m608 44-4 17h8Z" fill="#496063" />
    </svg>
    <figcaption>{bbox.join(', ')} · EPSG:4326 · Geographic context, not a delivered product.</figcaption>
  </figure>;
}
