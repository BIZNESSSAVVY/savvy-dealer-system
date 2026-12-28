const FUNCTIONS_BASE_URL = "https://us-central1-savvy-ds-49b12.cloudfunctions.net";

export interface PublicVehicleRecord {
  id: string;
  [key: string]: any;
}

async function readJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { method: "GET", headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error(`Inventory service returned ${response.status}.`);
  return response.json() as Promise<T>;
}

export async function listPublicVehicles(dealerId: string): Promise<PublicVehicleRecord[]> {
  const query = new URLSearchParams({ dealerId });
  const result = await readJson<{ vehicles?: PublicVehicleRecord[] }>(`${FUNCTIONS_BASE_URL}/getPublicInventory?${query}`);
  return Array.isArray(result.vehicles) ? result.vehicles : [];
}

export async function getPublicVehicle(dealerId: string, vehicleId: string): Promise<PublicVehicleRecord | null> {
  const query = new URLSearchParams({ dealerId, vehicleId });
  const result = await readJson<{ vehicle?: PublicVehicleRecord }>(`${FUNCTIONS_BASE_URL}/getPublicVehicle?${query}`);
  return result.vehicle || null;
}
