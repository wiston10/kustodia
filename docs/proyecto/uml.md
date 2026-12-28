# Diagramas UML

Los fuentes están en [`uml/`](uml) en formato [PlantUML](https://plantuml.com). Para regenerarlos después de un cambio:
`java -jar plantuml.jar -tsvg docs/proyecto/uml/*.puml`.

## Casos de uso

![Casos de uso](uml/1-casos-de-uso.svg)

## Componentes

La app de escritorio y la móvil muestran la misma web, así que una regla se corrige una sola vez para los tres entornos.

![Componentes](uml/2-componentes.svg)

## Clases del dominio

Solo las entidades principales. El esquema completo está en `db/migrations/`.

![Clases](uml/3-clases.svg)

## Secuencia: prestar un activo

Código: `apps/api/src/modules/loans.ts` y `apps/web/src/lib/offlineQueue.ts`.

![Secuencia de préstamo](uml/4-secuencia-prestamo.svg)

## Estados de un activo

![Estados](uml/5-estados-activo.svg)

## Despliegue

![Despliegue](uml/6-despliegue.svg)
