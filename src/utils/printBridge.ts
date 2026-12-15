export const PRINT_BRIDGE_URL = 'http://127.0.0.1:4789';

export interface PrintBridgeStatus {
  online: boolean;
  printerName?: string;
  sumatraFound?: boolean;
}

export async function checkPrintBridge(): Promise<PrintBridgeStatus> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 900);
    const resp = await fetch(`${PRINT_BRIDGE_URL}/health`, {
      method: 'GET',
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!resp.ok) {
      return { online: false };
    }
    const data = await resp.json();
    return {
      online: Boolean(data?.ok),
      printerName: data?.printerName,
      sumatraFound: Boolean(data?.sumatraFound),
    };
  } catch {
    return { online: false };
  }
}

export async function sendPdfToPrintBridge(
  pdfBase64: string,
  fileName: string
): Promise<{ success: boolean; printerName?: string; error?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const resp = await fetch(`${PRINT_BRIDGE_URL}/print`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pdfBase64, fileName }),
      signal: controller.signal,
    });
    clearTimeout(timer);

    const data = await resp.json();
    if (!resp.ok || !data?.success) {
      return { success: false, error: data?.error || `HTTP ${resp.status}` };
    }
    return { success: true, printerName: data?.printerName };
  } catch (err: any) {
    clearTimeout(timer);
    return { success: false, error: err?.message || 'Gagal menghubungi Print Bridge' };
  }
}
