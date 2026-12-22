/** Descripción OpenAPI de la parte pública. Las pruebas revisan que cada ruta exista y acepte llaves. */
type Op = [method: 'get' | 'post' | 'patch', path: string, summary: string, body?: Record<string, string>];

// Campos del cuerpo: "!" al final del nombre = obligatorio
const OPS: Op[] = [
  ['get', '/assets', 'Lista de activos. Filtros: search, status, categoryId, siteId, page, pageSize'],
  ['post', '/assets', 'Registrar un activo', { 'name!': 'string', code: 'string', categoryId: 'uuid', siteId: 'uuid', brand: 'string', model: 'string', serial: 'string', location: 'string', value: 'number' }],
  ['get', '/assets/{id}', 'Un activo con su préstamo, mantenimiento y reservas'],
  ['patch', '/assets/{id}', 'Cambiar un activo', { name: 'string', categoryId: 'uuid', brand: 'string', model: 'string', serial: 'string', location: 'string', value: 'number' }],
  ['get', '/assets/by-code/{code}', 'Buscar un activo por el código de su QR'],
  ['get', '/assets/{id}/history', 'Historial de un activo'],
  ['get', '/assets/{id}/maintenance', 'Mantenimientos de un activo y costo total'],
  ['post', '/assets/{id}/maintenance', 'Enviar a mantenimiento', { 'reason!': 'string', kind: 'correctivo|preventivo', provider: 'string' }],
  ['post', '/maintenance/{id}/close', 'Terminar un mantenimiento', { 'resolution!': 'string', cost: 'number', provider: 'string', condition: 'bueno|regular|danado' }],
  ['get', '/incidents', 'Incidencias. Filtros: status (abiertas, cerradas, todas), severity, kind, assetId, siteId, q, page, pageSize'],
  ['get', '/incidents/{id}', 'Una incidencia con su bitácora'],
  ['post', '/incidents', 'Abrir una incidencia (daño, pérdida, robo o falla)', { 'kind!': 'dano|perdida|robo|falla|otro', assetCode: 'string', assetId: 'uuid', severity: 'alta|media|baja', title: 'string', description: 'string', assignedTo: 'uuid', dueAt: 'date-time' }],
  ['patch', '/incidents/{id}', 'Cambiar gravedad, estado, responsable o fecha límite', { severity: 'alta|media|baja', status: 'abierta|en_curso', assignedTo: 'uuid', dueAt: 'date-time' }],
  ['post', '/incidents/{id}/notes', 'Agregar una nota a la bitácora', { 'body!': 'string' }],
  ['post', '/incidents/{id}/close', 'Cerrar una incidencia', { 'outcome!': 'resuelta|descartada', 'resolution!': 'string', borrowerCharge: 'number' }],
  ['post', '/assets/{id}/retire', 'Dar de baja (no se puede deshacer)', { 'reason!': 'string', kind: 'perdida|robo|dano|obsoleto|otro' }],
  ['get', '/borrowers', 'Lista de personas. Filtros: search, page, pageSize'],
  ['post', '/borrowers', 'Registrar una persona', { 'code!': 'string', 'fullName!': 'string', email: 'string', phone: 'string', groupName: 'string', cardCode: 'string' }],
  ['patch', '/borrowers/{id}', 'Cambiar una persona', { fullName: 'string', email: 'string', phone: 'string', groupName: 'string', cardCode: 'string', isActive: 'boolean' }],
  ['get', '/loans', 'Lista de préstamos. Filtro status: open, overdue, closed, all'],
  ['get', '/loans/{id}', 'Un préstamo con fotos, daños y firma'],
  ['post', '/loans/checkout', 'Prestar un activo. clientId evita duplicados si repites la petición', { 'assetCode!': 'string', 'borrowerCode!': 'string', dueAt: 'date-time', condition: 'bueno|regular|danado', notes: 'string', clientId: 'string' }],
  ['post', '/loans/return', 'Recibir una devolución', { 'assetCode!': 'string', condition: 'bueno|regular|danado', notes: 'string', clientId: 'string' }],
  ['post', '/loans/{id}/renew', 'Correr la fecha de devolución', { 'dueAt!': 'date-time' }],
  ['get', '/requests', 'Solicitudes. Filtro status: pendiente, todas'],
  ['post', '/requests', 'Pedir visto bueno para prestar', { 'assetCode!': 'string', 'borrowerCode!': 'string', endsAt: 'date-time', note: 'string' }],
  ['post', '/requests/{id}/approve', 'Aprobar una solicitud', { note: 'string' }],
  ['post', '/requests/{id}/reject', 'Rechazar una solicitud', { note: 'string' }],
  ['get', '/calendar', 'Reservas y préstamos entre dos fechas. Obligatorios: from, to'],
  ['post', '/reservations', 'Reservar un activo', { 'assetId!': 'uuid', 'borrowerId!': 'uuid', 'startsAt!': 'date-time', 'endsAt!': 'date-time' }],
  ['post', '/reservations/{id}/cancel', 'Cancelar una reserva'],
  ['get', '/categories', 'Categorías'],
  ['get', '/sites', 'Sedes'],
  ['get', '/transfers', 'Traslados entre sedes. Filtro status: en_transito, recibido, cancelado'],
  ['post', '/transfers', 'Despachar un traslado', { 'toSiteId!': 'uuid', 'assetCodes!': 'string[]', notes: 'string' }],
  ['post', '/transfers/{id}/receive', 'Recibir un traslado, completo o solo algunos activos', { assetCodes: 'string[]' }],
  ['get', '/metrics', 'Métricas. Filtros: days, siteId'],
  ['get', '/events', 'Eventos de negocio en orden (llave de gestión). Para leer sin webhooks: guarda next y pide ?after=next. Filtros: after, before, type, entityId, limit (hasta 500)'],
  ['get', '/events/catalog', 'Catálogo de eventos: tipo, descripción, entidad y versión del formato'],
  ['get', '/metrics/sites', 'Indicadores por sede con su definición (disponibilidad, uso, a tiempo, vencidos, incidencias, costos). Filtro: days'],
  ['get', '/reports/{type}', 'Informe en archivo. type: inventario, prestamos, vencidos, mantenimiento, sedes, auditoria. Filtros: format (xlsx, pdf), days, siteId'],
];

const schema = (t: string): object => {
  if (t.endsWith('[]')) return { type: 'array', items: schema(t.slice(0, -2)) };
  if (t.includes('|')) return { type: 'string', enum: t.split('|') };
  if (t === 'uuid' || t === 'date-time') return { type: 'string', format: t };
  return { type: t };
};

export function openapi(serverUrl: string) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const [method, path, summary, body] of OPS) {
    const fields = Object.entries(body ?? {});
    (paths[path] ??= {})[method] = {
      summary,
      tags: [path.split('/')[1]],
      parameters: [...path.matchAll(/\{(\w+)\}/g)].map((m) => ({ name: m[1], in: 'path', required: true, schema: { type: 'string' } })),
      ...(body
        ? {
            requestBody: {
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: Object.fromEntries(fields.map(([k, t]) => [k.replace('!', ''), schema(t)])),
                    ...(fields.some(([k]) => k.endsWith('!')) ? { required: fields.filter(([k]) => k.endsWith('!')).map(([k]) => k.slice(0, -1)) } : {}),
                  },
                },
              },
            },
          }
        : {}),
      responses: { '2XX': { description: 'Correcto' }, default: { $ref: '#/components/responses/Error' } },
    };
  }
  return {
    openapi: '3.1.0',
    info: { title: 'API de Kustodia', version: '1', description: 'Autenticación: Authorization: Bearer kst_... Crea la llave en Ajustes, Integraciones. Límite: 120 peticiones por minuto por llave.' },
    servers: [{ url: `${serverUrl}/api/v1` }],
    security: [{ llave: [] }],
    paths,
    components: {
      securitySchemes: { llave: { type: 'http', scheme: 'bearer' } },
      responses: {
        Error: {
          description: 'Error',
          content: { 'application/json': { schema: { type: 'object', properties: { error: { type: 'string' }, message: { type: 'string' } }, required: ['error', 'message'] } } },
        },
      },
    },
  };
}
