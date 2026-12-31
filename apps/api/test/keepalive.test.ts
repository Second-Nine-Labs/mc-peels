import { describe, expect, it, vi } from 'vitest';

const { ping } = vi.hoisted(() => ({ ping: vi.fn() }));
vi.mock('../src/core/keepalive.js', () => ({ pingDatabase: ping }));

const { createApp } = await import('../src/http/app.js');

describe('GET /cron/keepalive', () => {
  it('pings the database without requiring auth', async () => {
    ping.mockResolvedValueOnce(undefined);
    const res = await createApp().request('/cron/keepalive');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(ping).toHaveBeenCalledOnce();
  });

  it('fails loudly when the database is unreachable', async () => {
    ping.mockRejectedValueOnce(new Error('unreachable'));
    const res = await createApp().request('/cron/keepalive');
    expect(res.status).toBe(500);
  });
});
