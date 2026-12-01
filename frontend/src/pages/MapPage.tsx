import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { Layers, RefreshCw } from 'lucide-react';
import { api } from '../api/client';
import { ErrorBanner, PageHeader, Spinner } from '../components/Ui';

interface GisPointItem {
  specimenId: string;
  accessionCode: string;
  scientificName: string | null;
  latitude: number;
  longitude: number;
  precision: string;
}

interface GisClusterItem {
  count: number;
  latitude: number;
  longitude: number;
  sampleSpecimenId: string;
}

type GisResponse =
  | { mode: 'points'; total: number; truncated: boolean; points: GisPointItem[] }
  | { mode: 'clusters'; total: number; truncated: boolean; clusters: GisClusterItem[] };

interface RegionRow {
  region: string;
  specimens: number;
  speciesRichness: number;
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
        api.get<{ data: GisResponse }>('/gis/specimens', {
          zoom,
          mode,
          region: regionFilter.trim() || undefined,
        }),
        api.get<{ data: RegionRow[] }>('/gis/regions', {
          region: regionFilter.trim() || undefined,
        }),
      ]);
      const payload = ptsRes.data;
      setRegions(regRes.data);

      const group = layerRef.current;
      if (group) {
        group.clearLayers();
        const bounds: [number, number][] = [];
        if (payload.mode === 'points') {
          for (const pt of payload.points) {
            if (typeof pt.latitude !== 'number' || typeof pt.longitude !== 'number') continue;
            bounds.push([pt.latitude, pt.longitude]);
            const marker = L.circleMarker([pt.latitude, pt.longitude], {
              radius: 6,
              color: '#1b4332',
              fillColor: '#2d6a4f',
              fillOpacity: 0.78,
              weight: 1.5,
            });
            marker.bindPopup(
              `<strong>${pt.accessionCode}</strong><br/><em>${pt.scientificName ?? 'Unidentified'}</em><br/><small>${pt.precision}</small>`,
            );
            marker.addTo(group);
          }
        } else {
          for (const cl of payload.clusters) {
            if (typeof cl.latitude !== 'number' || typeof cl.longitude !== 'number') continue;
            bounds.push([cl.latitude, cl.longitude]);
            const marker = L.circleMarker([cl.latitude, cl.longitude], {
              radius: Math.min(24, 8 + Math.sqrt(cl.count) * 3),
              color: '#1b4332',
              fillColor: '#52b788',
              fillOpacity: 0.78,
              weight: 1.5,
            });
            marker.bindPopup(`Cluster: <strong>${cl.count}</strong> specimen(s)`);
            marker.addTo(group);
          }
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
                    <span className="mono muted">{r.specimens} ({r.speciesRichness} spp.)</span>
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
