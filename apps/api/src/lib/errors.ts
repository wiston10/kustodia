export type ErrorCode =
  | 'BAD_REQUEST'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'NOT_AVAILABLE'
  | 'BORROWER_BLOCKED'
  | 'LOAN_LIMIT'
  | 'RESERVED'
  | 'PLAN_LIMIT'
  | 'PLAN_FEATURE'
  | 'APPROVAL_REQUIRED'
  | 'GATEWAY'
  | 'LOCKED';

const STATUS: Record<ErrorCode, number> = {
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  PLAN_LIMIT: 402,
  PLAN_FEATURE: 402,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  NOT_AVAILABLE: 409,
  BORROWER_BLOCKED: 409,
  LOAN_LIMIT: 409,
  RESERVED: 409,
  APPROVAL_REQUIRED: 409,
  LOCKED: 429,
  GATEWAY: 502,
};

/** Error de negocio con código estable (para la web) y status HTTP. */
export class AppError extends Error {
  readonly statusCode: number;
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: Record<string, unknown>
  ) {
    super(message);
    this.statusCode = STATUS[code];
  }
}

export const notFound = (what: string) => new AppError('NOT_FOUND', `${what} no encontrado.`);
