import { useState, useEffect, useMemo, useCallback } from 'react';
import { useSettings } from '../../context/SettingsContext';
import { buildAcademicYearOptions } from '../../utils/academicYear';
import {
  fetchSchoolStockSnapshot,
  computeAllSchoolsStockSummaries,
  isLevelMatchForCoordinator,
  type SchoolStockSnapshot,
} from '../../utils/schoolStockLedger';
import * as XLSX from 'xlsx';

export default function KopkarSchoolStockMonitor() {
  const { activeAcademicYear, academicYears } = useSettings();
  const [yearFilter, setYearFilter] = useState<string>(activeAcademicYear);
  const [levelFilter, setLevelFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [snapshot, setSnapshot] = useState<SchoolStockSnapshot | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [expandedSchool, setExpandedSchool] = useState<string | null>(null);

  useEffect(() => {
    if (activeAcademicYear) setYearFilter(activeAcademicYear);
  }, [activeAcademicYear]);

  const loadSnapshot = useCallback(async () => {
    setIsLoading(true);
    try {
      const snap = await fetchSchoolStockSnapshot(yearFilter);
      setSnapshot(snap);
    } catch (err) {
      console.error('Error loading Kopkar school stock monitor:', err);
    } finally {
      setIsLoading(false);
    }
  }, [yearFilter]);

  useEffect(() => {
    loadSnapshot();
  }, [loadSnapshot]);

  const yearOptions = useMemo(
    () => buildAcademicYearOptions(academicYears, [activeAcademicYear], activeAcademicYear),
    [academicYears, activeAcademicYear]
  );

  const schoolSummaries = useMemo(() => {
    if (!snapshot) return [];
    const list = computeAllSchoolsStockSummaries(snapshot, levelFilter);
    const q = searchQuery.toLowerCase().trim();
    if (!q) return list;
    return list.filter(
      (s) =>
        s.schoolName.toLowerCase().includes(q) ||
        s.schoolLevel.toLowerCase().includes(q) ||
        s.items.some((it) => it.name.toLowerCase().includes(q))
    );
  }, [snapshot, levelFilter, searchQuery]);

  const completedMutations = useMemo(() => {
    if (!snapshot) return [];
    return snapshot.mutations.filter((m) => {
      if (m.status !== 'received') return false;
      if (levelFilter !== 'ALL' && !isLevelMatchForCoordinator(levelFilter, m.schoolLevel)) return false;
      return true;
    });
  }, [snapshot, levelFilter]);

  const totals = useMemo(() => {
    return schoolSummaries.reduce(
      (acc, s) => {
        acc.schools++;
        acc.inKopkar += s.inKopkarTotal;
        acc.outKanvas += s.outKanvasTotal;
        acc.outReturn += s.outReturnTotal;
        acc.remaining += s.physicalBalanceTotal;
        if (s.physicalBalanceTotal === 0) acc.clearCount++;
        return acc;
      },
      { schools: 0, inKopkar: 0, outKanvas: 0, outReturn: 0, remaining: 0, clearCount: 0 }
    );
  }, [schoolSummaries]);

  const handleExportExcel = () => {
    if (schoolSummaries.length === 0) {
      alert('Tidak ada data stok sekolah untuk diekspor.');
      return;
    }

    const summaryRows = schoolSummaries.map((s, idx) => ({
      No: idx + 1,
      'Unit Sekolah': s.schoolName,
      Jenjang: s.schoolLevel || '-',
      'Diterima dari Koperasi': s.inKopkarTotal,
      'Mutasi Masuk (+)': s.inMutationTotal,
      'Diserahkan Kanvas (-)': s.outKanvasTotal,
      'Mutasi Keluar (-)': s.outMutationTotal,
      'Retur Koperasi (-)': s.outReturnTotal,
      'Sisa Stok di Sekolah': s.physicalBalanceTotal,
      Status: s.physicalBalanceTotal === 0 ? 'CLEAR (0)' : 'MASIH ADA SISA',
    }));

    const detailRows: any[] = [];
    schoolSummaries.forEach((s) => {
      s.items
        .filter((it) => it.physicalBalance !== 0)
        .forEach((it) => {
          detailRows.push({
            'Unit Sekolah': s.schoolName,
            Jenjang: s.schoolLevel || '-',
            'Nama Seragam': it.name,
            Ukuran: it.size,
            'Masuk Koperasi': it.inKopkar,
            'Mutasi (+)': it.inMutation,
            'Keluar Kanvas': it.outKanvas,
            'Mutasi (-)': it.outMutation,
            'Retur Koperasi': it.outReturn,
            'Sisa Stok di Sekolah': it.physicalBalance,
          });
        });
    });

    const wb = XLSX.utils.book_new();
    const ws1 = XLSX.utils.json_to_sheet(summaryRows);
    XLSX.utils.book_append_sheet(wb, ws1, 'Ringkasan Sekolah');

    if (detailRows.length > 0) {
      const ws2 = XLSX.utils.json_to_sheet(detailRows);
      XLSX.utils.book_append_sheet(wb, ws2, 'Rincian Sisa per Ukuran');
    }

    if (completedMutations.length > 0) {
      const mutRows = completedMutations.map((m) => ({
        'No. Mutasi': m.id,
        Jenjang: m.schoolLevel,
        'Dari Sekolah (Pengurang Kewajiban)': m.fromSchoolName,
        'Ke Sekolah (Penambah Kewajiban)': m.toSchoolName,
        'Disetujui Koordinator': m.approvedBy || '-',
        'Tgl Diterima': m.receivedAt ? new Date(m.receivedAt).toLocaleDateString('id-ID') : '-',
        Rincian: m.items.map((it) => `${it.name} (${it.size}) x${it.quantity}`).join('; '),
      }));
      const ws3 = XLSX.utils.json_to_sheet(mutRows);
      XLSX.utils.book_append_sheet(wb, ws3, 'Mutasi Antar Sekolah');
    }

    XLSX.writeFile(wb, `Pantauan_Stok_Sekolah_${levelFilter}_${yearFilter}.xlsx`);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '18px', paddingTop: '16px' }}>
      {/* KPI Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '12px' }}>
        <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px' }}>
          <div style={{ fontSize: '0.74rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Unit Sekolah</div>
          <div style={{ fontSize: '1.45rem', fontWeight: 800, color: '#0F2C59' }}>{totals.schools}</div>
          <div style={{ fontSize: '0.73rem', color: '#059669', fontWeight: 600 }}>{totals.clearCount} sekolah Clear (0)</div>
        </div>
        <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px' }}>
          <div style={{ fontSize: '0.74rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Diterima Sekolah</div>
          <div style={{ fontSize: '1.45rem', fontWeight: 800, color: '#0284c7' }}>{totals.inKopkar.toLocaleString('id-ID')} pcs</div>
        </div>
        <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px' }}>
          <div style={{ fontSize: '0.74rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Keluar Kanvas (Sah)</div>
          <div style={{ fontSize: '1.45rem', fontWeight: 800, color: '#059669' }}>{totals.outKanvas.toLocaleString('id-ID')} pcs</div>
        </div>
        <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px' }}>
          <div style={{ fontSize: '0.74rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Diretur ke Koperasi</div>
          <div style={{ fontSize: '1.45rem', fontWeight: 800, color: '#475569' }}>{totals.outReturn.toLocaleString('id-ID')} pcs</div>
        </div>
        <div style={{ background: '#fffbeb', border: '1.5px solid #fcd34d', borderRadius: '12px', padding: '14px' }}>
          <div style={{ fontSize: '0.74rem', fontWeight: 700, color: '#92400e', textTransform: 'uppercase' }}>Total Sisa di Sekolah</div>
          <div style={{ fontSize: '1.45rem', fontWeight: 800, color: '#b45309' }}>{totals.remaining.toLocaleString('id-ID')} pcs</div>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center', justifyContent: 'space-between', background: '#ffffff', padding: '14px', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center', flex: 1 }}>
          <input
            type="text"
            placeholder="Cari nama sekolah atau nama seragam..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            style={{ flex: '1 1 220px', padding: '8px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.84rem' }}
          />
          <select
            value={levelFilter}
            onChange={(e) => setLevelFilter(e.target.value)}
            style={{ padding: '8px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.84rem', fontWeight: 700 }}
          >
            <option value="ALL">Semua Jenjang</option>
            <option value="TK">Jenjang TK</option>
            <option value="SD">Jenjang SD</option>
            <option value="SMP">Jenjang SMP</option>
            <option value="SMA">Jenjang SMA</option>
            <option value="SPK">Semua Sekolah SPK</option>
          </select>
          <select
            value={yearFilter}
            onChange={(e) => setYearFilter(e.target.value)}
            style={{ padding: '8px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.84rem', fontWeight: 700 }}
          >
            {yearOptions.map((yr) => (
              <option key={yr} value={yr}>
                TA {yr} {yr === activeAcademicYear ? '(Aktif)' : ''}
              </option>
            ))}
            <option value="ALL">Semua TA</option>
          </select>
        </div>

        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            type="button"
            onClick={handleExportExcel}
            style={{ padding: '8px 14px', borderRadius: '8px', border: 'none', background: '#059669', color: '#fff', fontWeight: 700, fontSize: '0.82rem', cursor: 'pointer' }}
          >
            📥 Export Excel
          </button>
          <button
            type="button"
            onClick={loadSnapshot}
            disabled={isLoading}
            style={{ padding: '8px 14px', borderRadius: '8px', border: 'none', background: '#0F2C59', color: '#fff', fontWeight: 700, fontSize: '0.82rem', cursor: 'pointer' }}
          >
            {isLoading ? '⏳...' : '🔄 Segarkan'}
          </button>
        </div>
      </div>

      {/* Tabel Stok Per Sekolah */}
      <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '14px', overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.84rem' }}>
          <thead>
            <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0', textAlign: 'left' }}>
              <th style={{ padding: '12px' }}>Unit Sekolah</th>
              <th style={{ padding: '12px', textAlign: 'center' }}>Jenjang</th>
              <th style={{ padding: '12px', textAlign: 'center' }}>Masuk Koperasi</th>
              <th style={{ padding: '12px', textAlign: 'center' }}>Mutasi (+/−)</th>
              <th style={{ padding: '12px', textAlign: 'center' }}>Keluar Kanvas</th>
              <th style={{ padding: '12px', textAlign: 'center' }}>Retur Koperasi</th>
              <th style={{ padding: '12px', textAlign: 'center' }}>Sisa di Sekolah</th>
              <th style={{ padding: '12px', textAlign: 'center' }}>Rincian</th>
            </tr>
          </thead>
          <tbody>
            {isLoading ? (
              <tr>
                <td colSpan={8} style={{ textAlign: 'center', padding: '36px', color: '#64748b' }}>
                  ⏳ Menghitung stok beredar di seluruh sekolah...
                </td>
              </tr>
            ) : schoolSummaries.length === 0 ? (
              <tr>
                <td colSpan={8} style={{ textAlign: 'center', padding: '36px', color: '#64748b' }}>
                  Tidak ada data sekolah untuk filter ini.
                </td>
              </tr>
            ) : (
              schoolSummaries.map((s) => {
                const isExpanded = expandedSchool === s.schoolName;
                return (
                  <>
                    <tr key={s.schoolName} style={{ borderBottom: '1px solid #f1f5f9' }}>
                      <td style={{ padding: '12px', fontWeight: 700, color: '#0F2C59' }}>{s.schoolName}</td>
                      <td style={{ padding: '12px', textAlign: 'center' }}>
                        <span style={{ padding: '2px 8px', borderRadius: '999px', background: '#e0f2fe', color: '#0369a1', fontWeight: 700, fontSize: '0.74rem' }}>
                          {s.schoolLevel || '-'}
                        </span>
                      </td>
                      <td style={{ padding: '12px', textAlign: 'center', fontWeight: 700 }}>{s.inKopkarTotal}</td>
                      <td style={{ padding: '12px', textAlign: 'center', fontWeight: 700, color: '#0284c7' }}>
                        +{s.inMutationTotal} / −{s.outMutationTotal}
                      </td>
                      <td style={{ padding: '12px', textAlign: 'center', fontWeight: 700, color: '#059669' }}>−{s.outKanvasTotal}</td>
                      <td style={{ padding: '12px', textAlign: 'center', fontWeight: 700, color: '#475569' }}>−{s.outReturnTotal}</td>
                      <td style={{ padding: '12px', textAlign: 'center' }}>
                        <span
                          style={{
                            padding: '4px 10px',
                            borderRadius: '999px',
                            fontWeight: 800,
                            fontSize: '0.8rem',
                            background: s.physicalBalanceTotal === 0 ? '#dcfce7' : s.physicalBalanceTotal < 0 ? '#fee2e2' : '#fef3c7',
                            color: s.physicalBalanceTotal === 0 ? '#166534' : s.physicalBalanceTotal < 0 ? '#b91c1c' : '#92400e',
                          }}
                        >
                          {s.physicalBalanceTotal === 0 ? '✅ Clear (0)' : `${s.physicalBalanceTotal} pcs`}
                        </span>
                      </td>
                      <td style={{ padding: '12px', textAlign: 'center' }}>
                        <button
                          type="button"
                          onClick={() => setExpandedSchool(isExpanded ? null : s.schoolName)}
                          style={{ padding: '4px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#f8fafc', fontSize: '0.76rem', fontWeight: 700, cursor: 'pointer' }}
                        >
                          {isExpanded ? 'Tutup ▲' : `Detail (${s.items.length}) ▼`}
                        </button>
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr key={`${s.schoolName}-detail`}>
                        <td colSpan={8} style={{ background: '#f8fafc', padding: '12px 18px', borderBottom: '1px solid #cbd5e1' }}>
                          {s.items.length === 0 ? (
                            <div style={{ fontSize: '0.8rem', color: '#64748b' }}>Belum ada transaksi barang pada sekolah ini.</div>
                          ) : (
                            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.78rem', background: '#fff', border: '1px solid #e2e8f0' }}>
                              <thead>
                                <tr style={{ background: '#f1f5f9' }}>
                                  <th style={{ padding: '6px 8px', textAlign: 'left' }}>Nama Seragam</th>
                                  <th style={{ padding: '6px 8px', textAlign: 'center' }}>Ukuran</th>
                                  <th style={{ padding: '6px 8px', textAlign: 'center' }}>Masuk</th>
                                  <th style={{ padding: '6px 8px', textAlign: 'center' }}>Mutasi</th>
                                  <th style={{ padding: '6px 8px', textAlign: 'center' }}>Kanvas</th>
                                  <th style={{ padding: '6px 8px', textAlign: 'center' }}>Retur</th>
                                  <th style={{ padding: '6px 8px', textAlign: 'center' }}>Sisa Fisik</th>
                                </tr>
                              </thead>
                              <tbody>
                                {s.items.map((it) => (
                                  <tr key={it.key} style={{ borderTop: '1px solid #f1f5f9' }}>
                                    <td style={{ padding: '6px 8px', fontWeight: 600 }}>{it.name}</td>
                                    <td style={{ padding: '6px 8px', textAlign: 'center', fontWeight: 700 }}>{it.size}</td>
                                    <td style={{ padding: '6px 8px', textAlign: 'center' }}>{it.inKopkar}</td>
                                    <td style={{ padding: '6px 8px', textAlign: 'center' }}>+{it.inMutation}/−{it.outMutation}</td>
                                    <td style={{ padding: '6px 8px', textAlign: 'center' }}>−{it.outKanvas}</td>
                                    <td style={{ padding: '6px 8px', textAlign: 'center' }}>−{it.outReturn}</td>
                                    <td style={{ padding: '6px 8px', textAlign: 'center', fontWeight: 800, color: it.physicalBalance === 0 ? '#059669' : '#b45309' }}>
                                      {it.physicalBalance} pcs
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          )}
                        </td>
                      </tr>
                    )}
                  </>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Lampiran Mutasi Antar Sekolah Selesai (Untuk Audit Penyesuaian Tagihan Koperasi) */}
      {completedMutations.length > 0 && (
        <div style={{ background: '#ffffff', border: '1px solid #bae6fd', borderRadius: '14px', padding: '16px' }}>
          <h4 style={{ margin: '0 0 6px 0', color: '#0369a1' }}>
            🔄 Catatan Mutasi Antar Sekolah Selesai ({completedMutations.length} Surat Mutasi)
          </h4>
          <p style={{ margin: '0 0 12px 0', fontSize: '0.8rem', color: '#475569' }}>
            Lampiran penyesuaian kewajiban stok &amp; nilai barang antar sekolah (disetujui Koordinator Jenjang).
          </p>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
            <thead>
              <tr style={{ background: '#f0f9ff', borderBottom: '1px solid #bae6fd', textAlign: 'left' }}>
                <th style={{ padding: '8px' }}>No. Mutasi</th>
                <th style={{ padding: '8px' }}>Dari Sekolah (−)</th>
                <th style={{ padding: '8px' }}>Ke Sekolah (+)</th>
                <th style={{ padding: '8px' }}>Rincian Barang</th>
                <th style={{ padding: '8px' }}>Disetujui Koordinator</th>
              </tr>
            </thead>
            <tbody>
              {completedMutations.map((m) => (
                <tr key={m.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                  <td style={{ padding: '8px', fontFamily: 'monospace', fontWeight: 800 }}>{m.id}</td>
                  <td style={{ padding: '8px', fontWeight: 600, color: '#b45309' }}>{m.fromSchoolName}</td>
                  <td style={{ padding: '8px', fontWeight: 600, color: '#059669' }}>{m.toSchoolName}</td>
                  <td style={{ padding: '8px' }}>
                    {m.items.map((it) => `${it.name} (${it.size || 'STANDAR'}) ×${it.quantity}`).join(', ')}
                  </td>
                  <td style={{ padding: '8px' }}>{m.approvedBy || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
