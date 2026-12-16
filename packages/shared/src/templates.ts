import type { Sector } from './types';

export interface CategoryTemplate {
  name: string;
  defaultLoanHours: number;
  requiresPhotos?: boolean;
}

export interface SectorTemplate {
  sector: Sector;
  label: string;
  /** Cómo se llama a quien recibe el préstamo en este sector. */
  borrowerLabel: string;
  /** Cómo se llama al grupo del prestatario (curso, área...). */
  groupLabel: string;
  categories: CategoryTemplate[];
}

/** Plantillas iniciales: al registrar la organización se crean estas categorías. */
export const SECTOR_TEMPLATES: Record<Sector, SectorTemplate> = {
  educacion: {
    sector: 'educacion',
    label: 'Educación',
    borrowerLabel: 'Estudiante',
    groupLabel: 'Curso o ficha',
    categories: [
      { name: 'Portátiles', defaultLoanHours: 8, requiresPhotos: true },
      { name: 'Tablets', defaultLoanHours: 8, requiresPhotos: true },
      { name: 'Libros', defaultLoanHours: 24 * 15 },
      { name: 'Equipos de laboratorio', defaultLoanHours: 4, requiresPhotos: true },
      { name: 'Herramientas de taller', defaultLoanHours: 4 },
      { name: 'Instrumentos musicales', defaultLoanHours: 24 * 3 },
      { name: 'Implementos deportivos', defaultLoanHours: 4 },
    ],
  },
  empresa: {
    sector: 'empresa',
    label: 'Empresas',
    borrowerLabel: 'Colaborador',
    groupLabel: 'Área',
    categories: [
      { name: 'Herramientas', defaultLoanHours: 24 },
      { name: 'Equipos de obra', defaultLoanHours: 24 * 7, requiresPhotos: true },
      { name: 'Radios', defaultLoanHours: 12 },
      { name: 'Vehículos de flota', defaultLoanHours: 24, requiresPhotos: true },
      { name: 'Llaves', defaultLoanHours: 10 },
      { name: 'Equipos de cómputo', defaultLoanHours: 24 * 30, requiresPhotos: true },
    ],
  },
  salud: {
    sector: 'salud',
    label: 'Salud',
    borrowerLabel: 'Responsable',
    groupLabel: 'Servicio o área',
    categories: [
      { name: 'Sillas de ruedas', defaultLoanHours: 24 },
      { name: 'Monitores', defaultLoanHours: 24 * 3, requiresPhotos: true },
      { name: 'Equipos biomédicos', defaultLoanHours: 24 * 2, requiresPhotos: true },
      { name: 'Camillas', defaultLoanHours: 12 },
    ],
  },
  eventos: {
    sector: 'eventos',
    label: 'Eventos y alquiler',
    borrowerLabel: 'Cliente',
    groupLabel: 'Evento',
    categories: [
      { name: 'Sonido', defaultLoanHours: 24 * 2, requiresPhotos: true },
      { name: 'Cámaras', defaultLoanHours: 24 * 2, requiresPhotos: true },
      { name: 'Luces', defaultLoanHours: 24 * 2 },
      { name: 'Mobiliario', defaultLoanHours: 24 * 3 },
    ],
  },
  municipio: {
    sector: 'municipio',
    label: 'Municipios y comunidades',
    borrowerLabel: 'Ciudadano',
    groupLabel: 'Barrio o sector',
    categories: [
      { name: 'Bicicletas públicas', defaultLoanHours: 4, requiresPhotos: true },
      { name: 'Libros de biblioteca', defaultLoanHours: 24 * 15 },
      { name: 'Equipos de defensa civil', defaultLoanHours: 24 * 3 },
    ],
  },
  coworking: {
    sector: 'coworking',
    label: 'Coworkings y conjuntos',
    borrowerLabel: 'Residente o miembro',
    groupLabel: 'Torre, apto o empresa',
    categories: [
      { name: 'Salas', defaultLoanHours: 2 },
      { name: 'Lockers', defaultLoanHours: 24 * 30 },
      { name: 'Parqueaderos', defaultLoanHours: 12 },
      { name: 'Herramientas comunitarias', defaultLoanHours: 24 },
    ],
  },
  otro: {
    sector: 'otro',
    label: 'Otro',
    borrowerLabel: 'Persona',
    groupLabel: 'Grupo',
    categories: [{ name: 'General', defaultLoanHours: 24 }],
  },
};
