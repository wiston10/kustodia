import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WEB_CSP } from '../src/lib/webSecurity';
import { setupTestApp, type TestApp } from './helpers';

// Un solo sitio Node.js (hosting compartido): la API sirve la web y un cron corre las tareas
const web = mkdtempSync(path.join(tmpdir(), 'kustodia-web-'));
mkdirSync(path.join(web, 'assets'));
writeFileSync(path.join(web, 'index.html'), '<!doctype html><title>Kustodia</title>');
writeFileSync(path.join(web, 'assets', 'app.js'), 'console.log(1)');
mkdirSync(path.join(web, '.well-known'));
writeFileSync(path.join(web, '.well-known', 'assetlinks.json'), '[]');
const TOKEN = 'clave-de-tareas-de-pruebas-0123456789abcdef';

let t: TestApp;
beforeAll(async () => (t = await setupTestApp(undefined, { webDist: web, jobsToken: TOKEN })));
afterAll(async () => t?.teardown());

describe('sitio único', () => {
  it('sirve la web y sus rutas, sin tapar la API', async () => {
    const home = await t.app.inject({ method: 'GET', url: '/' });
    expect(home.statusCode).toBe(200);
    expect(home.body).toContain('Kustodia');
    const route = await t.app.inject({ method: 'GET', url: '/plataforma' });
    expect(route.body).toContain('Kustodia');
    expect(route.headers['cache-control']).toBe('no-cache');
    expect(home.headers['content-security-policy']).toBe(WEB_CSP);
    expect(home.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    const asset = await t.app.inject({ method: 'GET', url: '/assets/app.js' });
    expect(asset.headers['cache-control']).toContain('immutable');
    expect((await t.app.inject({ method: 'GET', url: '/assets/falta.js' })).statusCode).toBe(404);
    expect((await t.app.inject({ method: 'GET', url: '/api/v1/no-existe' })).statusCode).toBe(404);
    expect((await t.call('GET', '/health')).status).toBe(200);
  });

  it('publica el enlace con la app de Android', async () => {
    const links = await t.app.inject({ method: 'GET', url: '/.well-known/assetlinks.json' });
    expect(links.statusCode).toBe(200);
    expect(links.headers['content-type']).toContain('application/json');
  });

  it('corre las tareas solo con la clave del cron', async () => {
    const url = '/api/v1/internal/jobs';
    expect((await t.app.inject({ method: 'POST', url })).statusCode).toBe(401);
    expect((await t.app.inject({ method: 'POST', url, headers: { 'x-jobs-token': 'otra' } })).statusCode).toBe(401);
    const ok = await t.app.inject({ method: 'POST', url, headers: { 'x-jobs-token': TOKEN } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ ok: true });
  });
});

describe('política de contenido', () => {
  it('Nginx (Docker) usa la misma que la API', () => {
    const conf = readFileSync(new URL('../../web/nginx.conf', import.meta.url), 'utf8');
    expect(conf).toContain(`Content-Security-Policy "${WEB_CSP}"`);
  });
});
