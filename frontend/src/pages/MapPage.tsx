import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { Layers, RefreshCw } from 'lucide-react';
import { api } from '../api/client';
import { ErrorBanner, PageHeader, Spinner } from '../components/Ui';

interface GisPoint {
  kind: 'point' | 'cluster';
  id?: string;
  accessionCode?: string;
  scientificName?: string | null;
  latitude: number;
  longitude: number;
  count?: number;
  precision?: string;
}

interface RegionRow {
  region: string;
  specimens: number;
  species: number;
}

export function MapPage() {
  const mapEl = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);

  const [mode, setMode] = useState<'auto' | 'points' | 'clusters'>('auto');
  const [regionFilter, setRegionFilter] = useState('');
  const [regions, setRegions] = useState<RegionRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    if (!mapEl.current || mapRef.current) return;
    const map = L.map(mapEl.current).setView([33.5, -6.5], 5);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);
    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
  }, []);

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const zoom = mapRef.current?.getZoom() ?? 6;
      const [ptsRes, regRes] = await Promise.all([
        api.get<{ data: { items?: GisPoint[] } | GisPoint[] }>('/gis/specimens', {
          zoom,
          mode,
          region: regionFilter.trim() || undefined,
        }),
        api.get<{ data: RegionRow[] }>('/gis/regions', {
          region: regionFilter.trim() || undefined,
        }),
      ]);
      const items = Array.isArray(ptsRes.data) ? ptsRes.data : ptsRes.data?.items ?? [];
      setRegions(regRes.data);

      const group = layerRef.current;
      if (group) {
        group.clearLayers();
        const bounds: [number, number][] = [];
        for (const pt of items) {
          if (typeof pt.latitude !== 'number' || typeof pt.longitude !== 'number') continue;
          bounds.push([pt.latitude, pt.longitude]);
          const isCluster = pt.kind === 'cluster' || (pt.count && pt.count > 1);
          const marker = L.circleMarker([pt.latitude, pt.longitude], {
            radius: isCluster ? Math.min(24, 8 + Math.sqrt(pt.count ?? 1) * 3) : 6,
            color: '#1b4332',
            fillColor: isCluster ? '#52b788' : '#2d6a4f',
            fillOpacity: 0.78,
            weight: 1.5,
          });
          const label = isCluster
            ? `Cluster: ${pt.count} specimens`
            : `<strong>${pt.accessionCode ?? 'Specimen'}</strong><br/><em>${pt.scientificName ?? 'Unidentified'}</em>`;
          marker.bindPopup(label);
          marker.addTo(group);
        }
        if (bounds.length > 0 && mapRef.current) {
          mapRef.current.fitBounds(bounds, { padding: [30, 30], maxZoom: 11 });
        }
      }
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, [mode]);

  return (
    <div className="stack">
      <PageHeader
        title="GIS Distribution Map"
        subtitle="PostGIS specimen points & clusters respecting coordinate restriction policies"
        actions={
          <div className="row">
            <input
              className="input"
              style={{ width: 170 }}
              placeholder="Filter region…"
              value={regionFilter}
              onChange={(e) => setRegionFilter(e.target.value)}
            />
            <select className="select" style={{ width: 130 }} value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
              <option value="auto">Auto</option>
              <option value="clusters">Clusters</option>
              <option value="points">Points</option>
            </select>
            <button className="btn btn-primary" onClick={() => void loadData()} disabled={loading}>
              <RefreshCw size={14} /> Refresh
            </button>
          </div>
        }
      />

      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      <div className="grid grid-3" style={{ alignItems: 'start' }}>
        <div className="card" style={{ gridColumn: 'span 2', overflow: 'hidden' }}>
          <div ref={mapEl} style={{ height: 520, width: '100%' }} />
        </div>

        <div className="card">
          <div className="card-header">
            <h3 className="card-title row"><Layers size={16} /> Regional Richness</h3>
          </div>
          <div className="card-body">
            {loading ? (
              <Spinner />
            ) : regions.length === 0 ? (
              <span className="muted text-sm">No georeferenced specimens in this view.</span>
            ) : (
              <div className="stack" style={{ gap: 8 }}>
                {regions.slice(0, 15).map((r) => (
                  <div className="row-between text-sm" key={r.region}>
                    <span>{r.region}</span>
                    <span className="mono muted">{r.specimens} ({r.species} spp.)</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
