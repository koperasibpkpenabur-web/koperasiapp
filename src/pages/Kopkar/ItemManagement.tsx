import { useState } from 'react';
import ProductCatalog from './ProductCatalog';
import StockManagement from './StockManagement';
import KopkarSchoolStockMonitor from './KopkarSchoolStockMonitor';
import './kopkar.css';

const ItemManagement = () => {
  const [activeTab, setActiveTab] = useState<'catalog' | 'stock' | 'school_stock'>('catalog');

  return (
    <div className="kopkar-dashboard">
      <div className="kopkar-header" style={{ marginBottom: '24px' }}>
        <h2 className="kopkar-title">📦 Manajemen Barang</h2>
        <p className="kopkar-subtitle">Kelola harga barang (HPP/Fee), master barang, stok gudang koperasi, dan pantauan stok beredar di sekolah.</p>
      </div>

      {/* Tabs */}
      <div className="kopkar-tabs" style={{ marginBottom: '24px', display: 'flex', gap: '16px', borderBottom: '1px solid #e2e8f0', paddingBottom: '12px', flexWrap: 'wrap' }}>
        <button 
          className={`btn-tab ${activeTab === 'catalog' ? 'active' : ''}`} 
          onClick={() => setActiveTab('catalog')} 
          style={{ fontWeight: activeTab === 'catalog' ? 'bold' : 'normal', background: 'none', border: 'none', cursor: 'pointer', color: activeTab === 'catalog' ? '#0284c7' : '#64748b' }}
        >
          🏷️ Katalog & Harga
        </button>
        <button 
          className={`btn-tab ${activeTab === 'stock' ? 'active' : ''}`} 
          onClick={() => setActiveTab('stock')} 
          style={{ fontWeight: activeTab === 'stock' ? 'bold' : 'normal', background: 'none', border: 'none', cursor: 'pointer', color: activeTab === 'stock' ? '#0284c7' : '#64748b' }}
        >
          📦 Stok Barang Gudang
        </button>
        <button 
          className={`btn-tab ${activeTab === 'school_stock' ? 'active' : ''}`} 
          onClick={() => setActiveTab('school_stock')} 
          style={{ fontWeight: activeTab === 'school_stock' ? 'bold' : 'normal', background: 'none', border: 'none', cursor: 'pointer', color: activeTab === 'school_stock' ? '#0284c7' : '#64748b' }}
        >
          🏫 Stok Beredar di Sekolah
        </button>
      </div>

      <div style={{ marginTop: '-24px' }}>
        {activeTab === 'catalog' && <ProductCatalog />}
        {activeTab === 'stock' && <StockManagement />}
        {activeTab === 'school_stock' && <KopkarSchoolStockMonitor />}
      </div>
    </div>
  );
};

export default ItemManagement;
