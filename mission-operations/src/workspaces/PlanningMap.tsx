import React, { useEffect, useRef, useState } from 'react';
import type { OperationsSnapshot } from '../../server/service';

const worldSize = (zoom: number) => 256 * 2 ** zoom;
function projected(lng: number, lat: number, zoom: number) {
  const sin = Math.sin(Math.max(-85, Math.min(85, lat)) * Math.PI / 180);
  return [(lng + 180) / 360 * worldSize(zoom), (.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * worldSize(zoom)];
}
export function PlanningMap({ data, fitVersion }: { data: OperationsSnapshot; fitVersion: number }) {
  const { aoi, emergency } = data.reference;
  const [zoom, setZoom] = useState(11);
  const [center, setCenter] = useState(() => projected(aoi.lon, aoi.lat, 11));
  const [perimeter, setPerimeter] = useState(false);
  const [failed, setFailed] = useState(false);
  const drag = useRef<{ x: number; y: number; center: number[] } | null>(null);
  useEffect(() => { setZoom(11); setCenter(projected(aoi.lon, aoi.lat, 11)); }, [aoi.lon, aoi.lat, fitVersion]);
  const changeZoom = (change: number) => {
    const next = Math.max(3, Math.min(15, zoom + change));
    setCenter(center.map(value => value * 2 ** (next - zoom)));
    setZoom(next);
  };
  const point = (lng: number, lat: number) => {
    const p = projected(lng, lat, zoom);
    return [p[0] - center[0] + 500, p[1] - center[1] + 280];
  };
  const [west, south, east, north] = aoi.bbox;
  const corners = [[west, north], [east, north], [east, south], [west, south]];
  const tiles = [];
  for (let x = Math.floor((center[0] - 500) / 256); x <= Math.floor((center[0] + 500) / 256); x++) {
    for (let y = Math.floor((center[1] - 280) / 256); y <= Math.floor((center[1] + 280) / 256); y++) {
      if (y >= 0 && y < 2 ** zoom) tiles.push({ x, y, tileX: ((x % 2 ** zoom) + 2 ** zoom) % 2 ** zoom });
    }
  }
  return <section className="planning-map" aria-label="Area of interest map">
    <header><div><strong>{aoi.name}</strong><span>{aoi.id} · fixed customer AOI · EPSG:4326</span></div><div className="map-tools">
      <button className="btn" aria-label="Zoom in on area map" onClick={() => changeZoom(1)} disabled={zoom === 15}>+</button>
      <button className="btn" aria-label="Zoom out on area map" onClick={() => changeZoom(-1)} disabled={zoom === 3}>−</button>
      <button className="btn" onClick={() => { setZoom(11); setCenter(projected(aoi.lon, aoi.lat, 11)); }}>Fit AOI</button>
    </div></header>
    <svg viewBox="0 0 1000 560" role="img" data-zoom={zoom} data-aoi={aoi.id} aria-label={`Geographic map of ${aoi.name}; outlined customer area. Drag to pan or use the controls.`}
      onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); drag.current = { x: event.clientX, y: event.clientY, center }; }}
      onPointerMove={event => {
        if (!drag.current) return;
        const scale = 1000 / event.currentTarget.getBoundingClientRect().width;
        setCenter([drag.current.center[0] - (event.clientX - drag.current.x) * scale, Math.max(0, Math.min(worldSize(zoom), drag.current.center[1] - (event.clientY - drag.current.y) * scale))]);
      }} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>
      <defs><pattern id="planning-map-grid" width="100" height="100" patternUnits="userSpaceOnUse"><path d="M100 0H0V100" fill="none" stroke="#79909f" strokeOpacity=".2" /></pattern></defs>
      <rect width="1000" height="560" fill="#243e4d" />
      {tiles.map(tile => <image key={`${zoom}-${tile.x}-${tile.y}`} x={tile.x * 256 - center[0] + 500} y={tile.y * 256 - center[1] + 280} width="256" height="256"
        href={`https://tile.openstreetmap.org/${zoom}/${tile.tileX}/${tile.y}.png`} onError={() => setFailed(true)} />)}
      <rect width="1000" height="560" fill="url(#planning-map-grid)" />
      <polygon points={corners.map(([lng, lat]) => point(lng, lat).join(',')).join(' ')} fill="#2589bd1a" stroke="#37bce9" strokeWidth="3" vectorEffect="non-scaling-stroke" />
      {perimeter && <polygon points={emergency.perimeter.map(([lng, lat]) => point(lng, lat).join(',')).join(' ')} fill="#d47a4040" stroke="#ed9b53" strokeWidth="2" />}
      <circle cx={point(aoi.lon, aoi.lat)[0]} cy={point(aoi.lon, aoi.lat)[1]} r="5" fill="#fff" stroke="#187ba2" strokeWidth="2" />
    </svg>
    <div className="map-tools map-pan" aria-label="Pan area map">
      <button className="btn" aria-label="Pan map west" onClick={() => setCenter([center[0] - 100, center[1]])}>←</button>
      <button className="btn" aria-label="Pan map north" onClick={() => setCenter([center[0], Math.max(0, center[1] - 100)])}>↑</button>
      <button className="btn" aria-label="Pan map south" onClick={() => setCenter([center[0], Math.min(worldSize(zoom), center[1] + 100)])}>↓</button>
      <button className="btn" aria-label="Pan map east" onClick={() => setCenter([center[0] + 100, center[1]])}>→</button>
    </div>
    <footer><label className="checkbox"><input type="checkbox" checked={perimeter} onChange={event => setPerimeter(event.target.checked)} />Reported event perimeter</label><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a></footer>
    {failed && <p className="warning-box" role="status">Basemap tiles could not all be loaded. The coordinate-based AOI remains available; check connectivity or use the spatial globe.</p>}
    <p className="fine">{aoi.bbox.join(', ')} · Geographic basemap, not acquired imagery. Search results are future access windows, not catalogue products.</p>
  </section>;
}
