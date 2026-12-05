import { Activity, MemoryStick, Thermometer, Zap } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import type { GpuInfo, SystemInfo, TelemetrySample, Warning } from '../../api/types';
import { useI18n, type MessageKey } from '../../i18n/core';
import { formatBytes, formatClock, formatNumber, formatWithUnit } from '../../lib/format';
import { TableToggle } from '../charts/parts';
import { TimeSeriesChart, type SeriesPoint } from '../charts/TimeSeriesChart';
import { Notice } from '../ui/feedback';
import { Card, Meter } from '../ui/primitives';

const WINDOW_MS = 120_000;
const GIB = 1024 ** 3;

/* ---------------------------------------------------------------- warnings */

const KNOWN_WARNINGS = new Set(['on_battery', 'no_gpu', 'low_disk', 'engine_missing', 'thermal']);

export function WarningsList({ warnings }: { warnings: readonly Warning[] }) {
  const { t } = useI18n();
  if (warnings.length === 0) return null;
  return (
    <div className="stack stack--sm">
      {warnings.map((warning, index) => {
        const known = KNOWN_WARNINGS.has(warning.code);
        const title = known ? t(`warnings.${warning.code}.title` as MessageKey) : warning.message;
        const hint = known ? t(`warnings.${warning.code}.hint` as MessageKey) : warning.hint;
        return (
          <Notice key={`${warning.code}-${index}`} tone="warning" title={title}>
            {hint ? <p>{hint}</p> : null}
            {known && warning.message && warning.message !== title ? <p className="muted">{warning.message}</p> : null}
          </Notice>
        );
      })}
    </div>
  );
}

/* --------------------------------------------------------------------- GPU */

export function GpuCard({ gpu, latest }: { gpu: GpuInfo | undefined; latest: TelemetrySample | undefined }) {
  const { t, locale } = useI18n();
  if (!gpu) {
    return (
      <Card title={t('overview.graphics')}>
        <Notice tone="warning" title={t('overview.noGpuTitle')}>
          <p>{t('overview.noGpuText')}</p>
        </Notice>
      </Card>
    );
  }
  const total = latest?.vramTotalBytes ?? gpu.vramTotalBytes;
  const used = latest?.vramUsedBytes ?? gpu.vramUsedBytes;
  const usedText = formatBytes(used, locale, { binary: true, digits: 1 });
  const totalText = formatBytes(total, locale, { binary: true, digits: 0 });
  return (
    <Card className="gpu-card">
      <p className="gpu-card__eyebrow">{t('overview.graphics')}</p>
      <h2 className="gpu-card__name">{gpu.name}</h2>
      <div className="gpu-card__vram">
        <div className="row row--between">
          <span className="field__label">{t('overview.vram')}</span>
          <span className="tabular muted">
            {usedText} / {totalText}
          </span>
        </div>
        <Meter value={total > 0 ? used / total : 0} label={t('overview.vramUsed')} valueText={`${usedText} / ${totalText}`} />
      </div>
      <dl className="kv">
        {gpu.driverVersion ? (
          <>
            <dt>{t('overview.driver')}</dt>
            <dd className="tabular">{gpu.driverVersion}</dd>
          </>
        ) : null}
        {gpu.cudaVersion ? (
          <>
            <dt>{t('overview.cuda')}</dt>
            <dd className="tabular">{gpu.cudaVersion}</dd>
          </>
        ) : null}
        {gpu.computeCapability ? (
          <>
            <dt>{t('overview.compute')}</dt>
            <dd className="tabular">{gpu.computeCapability}</dd>
          </>
        ) : null}
        {gpu.powerLimitW ? (
          <>
            <dt>{t('overview.powerLimit')}</dt>
            <dd className="tabular">{formatWithUnit(gpu.powerLimitW, 'W', locale, 0)}</dd>
          </>
        ) : null}
      </dl>
    </Card>
  );
}

/* ------------------------------------------------------------------ system */

export function SystemCard({ system }: { system: SystemInfo }) {
  const { t, locale } = useI18n();
  const diskFree = system.disk.dataDirFreeBytes;
  const diskTotal = system.disk.dataDirTotalBytes;
  return (
    <Card title={t('overview.system')}>
      <dl className="kv">
        <dt>{t('overview.cpu')}</dt>
        <dd>
          {system.cpu.name}
          <div className="muted tabular">{t('overview.cpuCores', { cores: system.cpu.cores, threads: system.cpu.threads })}</div>
        </dd>
        <dt>{t('overview.ram')}</dt>
        <dd className="tabular">
          {formatBytes(system.memory.totalBytes, locale, { binary: true, digits: 0 })}
          <div className="muted">{t('overview.ramAvailable', { available: formatBytes(system.memory.availableBytes, locale, { binary: true }) })}</div>
        </dd>
        <dt>{t('overview.os')}</dt>
        <dd>
          {system.os.name} {system.os.version} <span className="muted">({system.os.arch})</span>
        </dd>
        <dt>{t('overview.diskFree')}</dt>
        <dd className="tabular">
          {formatBytes(diskFree, locale)} <span className="muted">/ {formatBytes(diskTotal, locale)}</span>
        </dd>
        <dt>{t('overview.dataDir')}</dt>
        <dd className="mono">{system.app.dataDir}</dd>
      </dl>
    </Card>
  );
}

/* --------------------------------------------------------------- telemetry */

interface TileSpec {
  key: 'gpuUtil' | 'vram' | 'power' | 'temp';
  label: string;
  icon: ReactNode;
  points: SeriesPoint[];
  domain: [number, number];
  format: (value: number) => string;
  formatHeadline: (value: number) => { value: string; unit: string };
  sub?: string;
}

/** Four small multiples (one measure each, never a dual axis) with live readouts. */
export function TelemetryPanel({ samples, gpu }: { samples: readonly TelemetrySample[]; gpu: GpuInfo | undefined }) {
  const { t, locale } = useI18n();
  const latest = samples[samples.length - 1];
  const end = latest?.t ?? 0;
  const xDomain: [number, number] = [end - WINDOW_MS, end];
  const recent = samples.filter((s) => s.t >= end - WINDOW_MS);

  const vramTotal = latest?.vramTotalBytes ?? gpu?.vramTotalBytes ?? 8 * GIB;
  const powerLimit = latest?.powerLimitW ?? gpu?.powerLimitW;
  const powerMax = powerLimit ?? Math.max(50, ...recent.map((s) => s.powerW ?? 0));
  const num = (value: number, digits = 0) => formatNumber(value, locale, { maxDigits: digits, minDigits: digits });

  const tiles: TileSpec[] = [
    {
      key: 'gpuUtil',
      label: t('overview.gpuUtil'),
      icon: <Activity size={15} aria-hidden="true" />,
      points: recent.map((s) => ({ t: s.t, v: s.gpuUtil })),
      domain: [0, 100],
      format: (v) => `${num(v)}%`,
      formatHeadline: (v) => ({ value: num(v), unit: '%' }),
    },
    {
      key: 'vram',
      label: t('overview.vramUsed'),
      icon: <MemoryStick size={15} aria-hidden="true" />,
      points: recent.map((s) => ({ t: s.t, v: s.vramUsedBytes !== undefined ? s.vramUsedBytes / GIB : undefined })),
      domain: [0, vramTotal / GIB],
      format: (v) => `${num(v, 1)} GB`,
      formatHeadline: (v) => ({ value: num(v, 1), unit: 'GB' }),
      sub: t('overview.ofLimit', { value: formatBytes(vramTotal, locale, { binary: true, digits: 0 }) }),
    },
    {
      key: 'power',
      label: t('overview.power'),
      icon: <Zap size={15} aria-hidden="true" />,
      points: recent.map((s) => ({ t: s.t, v: s.powerW })),
      domain: [0, powerMax],
      format: (v) => `${num(v)} W`,
      formatHeadline: (v) => ({ value: num(v), unit: 'W' }),
      sub: powerLimit ? t('overview.ofLimit', { value: `${num(powerLimit)} W` }) : undefined,
    },
    {
      key: 'temp',
      label: t('overview.temperature'),
      icon: <Thermometer size={15} aria-hidden="true" />,
      points: recent.map((s) => ({ t: s.t, v: s.tempC })),
      domain: [0, 100],
      format: (v) => `${num(v)} °C`,
      formatHeadline: (v) => ({ value: num(v), unit: '°C' }),
    },
  ];

  const tableRows = [...recent].reverse().filter((_, index) => index % 5 === 0).slice(0, 24);

  return (
    <div className="stack stack--sm">
      <div className="grid grid--4 telemetry">
        {tiles.map((tile) => (
          <TelemetryTile key={tile.key} tile={tile} xDomain={xDomain} formatTime={(time) => formatClock(time, locale)} emptyText={t('overview.noTelemetry')} />
        ))}
      </div>
      <TableToggle label={t('overview.liveTelemetry')}>
        <div className="table-wrap">
          <table className="table table--compact">
            <caption className="sr-only">{t('overview.liveTelemetry')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('chart.time')}</th>
                {tiles.map((tile) => (
                  <th key={tile.key} scope="col" className="num">
                    {tile.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {tableRows.map((sample) => (
                <tr key={sample.t}>
                  <th scope="row" className="tabular">
                    {formatClock(sample.t, locale)}
                  </th>
                  <td className="num">{sample.gpuUtil !== undefined ? `${num(sample.gpuUtil)}%` : '—'}</td>
                  <td className="num">{sample.vramUsedBytes !== undefined ? formatBytes(sample.vramUsedBytes, locale, { binary: true, digits: 1 }) : '—'}</td>
                  <td className="num">{sample.powerW !== undefined ? `${num(sample.powerW)} W` : '—'}</td>
                  <td className="num">{sample.tempC !== undefined ? `${num(sample.tempC)} °C` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </TableToggle>
    </div>
  );
}

function TelemetryTile({
  tile,
  xDomain,
  formatTime,
  emptyText,
}: {
  tile: TileSpec;
  xDomain: [number, number];
  formatTime: (t: number) => string;
  emptyText: string;
}) {
  const [hovered, setHovered] = useState<{ t: number; v: number } | null>(null);
  const lastDefined = [...tile.points].reverse().find((p) => typeof p.v === 'number');
  const shown = hovered ?? (lastDefined && typeof lastDefined.v === 'number' ? { t: lastDefined.t, v: lastDefined.v } : null);
  const headline = shown ? tile.formatHeadline(shown.v) : null;

  return (
    <div className="card telemetry-tile">
      <div className="stat stat--sm">
        <div className="stat__label">
          {tile.icon}
          {tile.label}
        </div>
        <div className="stat__value tabular" aria-live="off">
          {headline ? (
            <>
              {headline.value}
              <span className="stat__unit">{headline.unit}</span>
            </>
          ) : (
            <span className="muted telemetry-tile__empty">{emptyText}</span>
          )}
        </div>
        <div className="stat__sub tabular">{hovered ? formatTime(hovered.t) : (tile.sub ?? ' ')}</div>
      </div>
      <TimeSeriesChart
        variant="spark"
        points={tile.points}
        label={tile.label}
        formatValue={tile.format}
        formatTime={formatTime}
        xDomain={xDomain}
        yDomain={tile.domain}
        onActiveChange={setHovered}
      />
    </div>
  );
}

