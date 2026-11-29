import type { Snapshot } from '../server/types';

const time = (at: string) => new Date(at).toISOString().slice(11, 16);

export function IncidentMap({ data, at = data.state.clock }: { data: Snapshot; at?: string }) {
  const [west, south, east, north] = data.state.request.bbox;
  const observations = data.seed.emergency.observations.filter(o => Date.parse(o.at) <= Date.parse(at));
  const latest = observations.at(-1);
  const fire = data.seed.emergency.kind === 'wildfire';
  const xy = (lng: number, lat: number) => [48 + (lng - west) / (east - west) * 584, 321 - (lat - south) / (north - south) * 264];
  return <figure className={`incident-map ${fire ? 'fire' : ''}`}>
    <svg viewBox="0 0 680 360" role="img" aria-label={`Schematic area of interest in ${data.seed.scenario.areaLabel}, event perimeters and assets.`}>
      <rect width="680" height="360" fill="#e7eddf" />
      <g fill="none" stroke="#c5d0be" strokeWidth="1">
        {Array.from({ length: 10 }, (_, i) => <path key={i} d={`M${48 + i * 65} 57V321`} />)}
        {Array.from({ length: 5 }, (_, i) => <path key={i} d={`M48 ${57 + i * 66}H632`} />)}
        <path d="M0 140Q150 20 300 145T680 130M0 180Q150 60 300 185T680 170M0 220Q150 100 300 225T680 210M0 260Q150 140 300 265T680 250" stroke="#b2c2a8" />
      </g>
      <rect x="48" y="57" width="584" height="264" fill="none" stroke="#8a9b82" strokeDasharray="5 5" />
      <text x="48" y="28" fill="#435a46" fontSize="12">{data.seed.scenario.areaLabel.toUpperCase()} / AREA OF INTEREST</text>
      <text x="48" y="342" fill="#61745f" fontSize="10">{west}° E</text><text x="590" y="342" fill="#61745f" fontSize="10">{east}° E</text>
      <text x="7" y="64" fill="#61745f" fontSize="9">{north}°</text><text x="7" y="321" fill="#61745f" fontSize="9">{south}°</text>
      {observations.map((observation, index) => <polygon key={observation.id} points={observation.perimeter.map(p => xy(...p).join(',')).join(' ')} fill={fire ? '#d8753f' : '#3f95b7'} fillOpacity={index === observations.length - 1 ? .35 : .1} stroke={fire ? '#a64c27' : '#246c8d'} strokeWidth={index === observations.length - 1 ? 2 : 1} />)}
      {latest && <g><rect x="58" y="67" width="225" height="25" fill="#fff" fillOpacity=".85" /><text x="68" y="83" fill="#6a4229" fontSize="10">{time(latest.at)} UTC · {latest.areaKm2.toFixed(1)} km²</text></g>}
      {data.seed.emergency.assets.map(asset => {
        const [x, y] = xy(asset.lng, asset.lat);
        const left = x > 470;
        return <g key={asset.id}><rect x={x - 3} y={y - 3} width="6" height="6" fill="#354d40" /><text x={x + (left ? -11 : 11)} y={y + 3} fill="#354d40" fontSize="10" textAnchor={left ? 'end' : 'start'}>{asset.name}</text></g>;
      })}
      <path d="M610 115V85m-5 8 5-8 5 8" stroke="#405541" fill="none" /><text x="606" y="78" fill="#405541" fontSize="10">N</text>
    </svg>
    <figcaption>Area of interest and assets · area calculated from perimeter coordinates.</figcaption>
  </figure>;
}
