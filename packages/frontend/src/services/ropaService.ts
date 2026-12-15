import { getConfig } from '../config';
import { RopaRecord } from '../types/ropa.types';
import { authProblemMessage } from '../utils/authProblem';
import { getProblemDetail } from '../utils/problem';
import { authHeaders } from './auth';

const apiBase = () => getConfig().backendUrl;

/** Reads the RFC 9457 `detail` from a failed response, falling back to the
 *  bare status when the body isn't (parseable) problem+json. */
async function problemDetail(res: Response): Promise<string> {
  const body = await res.json().catch(() => null);
  return getProblemDetail(body, `HTTP ${res.status}`);
}

export class RopaService {
  static async listRopa(): Promise<RopaRecord[]> {
    const res = await fetch(`${apiBase()}/v1/assets/ropa`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { data } = (await res.json()) as { data: RopaRecord[] };
    return data;
  }

  static async getRopaByBpmnProcessId(bpmnProcessId: string): Promise<RopaRecord | null> {
    const res = await fetch(
      `${apiBase()}/v1/assets/ropa/by-bpmn-id/${encodeURIComponent(bpmnProcessId)}`
    );
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { data } = (await res.json()) as { data: RopaRecord };
    return data;
  }

  static async upsertRopa(
    record: Omit<RopaRecord, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }
  ): Promise<string> {
    const res = await fetch(`${apiBase()}/v1/assets/ropa`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
      body: JSON.stringify(record),
    });
    if (!res.ok)
      throw new Error(authProblemMessage(res.status, 'save') ?? (await problemDetail(res)));
    const { data } = (await res.json()) as { data: { id: string } };
    return data.id;
  }

  static async deleteRopa(id: string): Promise<void> {
    const res = await fetch(`${apiBase()}/v1/assets/ropa/${id}`, {
      method: 'DELETE',
      headers: await authHeaders(),
    });
    if (!res.ok)
      throw new Error(authProblemMessage(res.status, 'delete') ?? (await problemDetail(res)));
  }
}
