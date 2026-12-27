# Política de Contratos Verificables

Este documento define las fronteras de confianza del sistema skill-autoloader, quién es responsable de validar cada entrada, y cómo se representan los errores de validación. Prepara la arquitectura para una futura incorporación de Zod sin requerir rediseño de capas.

## 1. Principio fundamental

Todo dato que atraviese una frontera de confianza debe tener un contrato explícito y una validación apropiada en el punto de entrada.

El sistema de tipos de TypeScript por sí solo **no valida datos en runtime**. Un cast TypeScript no convierte un objeto externo inválido en uno válido. Por tanto:

- Los datos externos nunca se asumen válidos por el mero hecho de tener un tipo TypeScript.
- La validación ocurre en la frontera, antes de que los datos entren a Application/Domain.
- Una validación fallida nunca se convierte silenciosamente en un estado válido mediante coerciones o defaults.

## 2. Fronteras de confianza

Se considera frontera de confianza cualquier punto donde datos externos (procedentes del host Pi, del filesystem, o de configuración persistida) entran al sistema.

| #   | Frontera                          | Origen                                   | Consumidor                     | Tipo de datos                                          | Validación                                                                                                   |
| --- | --------------------------------- | ---------------------------------------- | ------------------------------ | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| C1  | Configuración JSON persistida     | Filesystem (`skill-autoloader.json`)     | ConfigRepository / Application | `AutoLoaderConfig`                                     | Estructura, schemaVersion, valores de policy, match rules válidos, preferencias con tipos correctos          |
| C2  | Frontmatter de SKILL.md           | Archivos de skills                       | Registry / Domain              | `DisableModelInvocation` (discriminado)                | Delimitadores correctos, clave `disable-model-invocation` con valor booleano estricto, sin claves duplicadas |
| C3  | Eventos Pi (`before_agent_start`) | Host Pi                                  | Inbound adapters               | `systemPromptOptions` (skills, sections, contextFiles) | Estructura del evento, skills como array, secciones como objeto                                              |
| C4  | Inventario de skills de Pi        | `event.systemPromptOptions.skills`       | SkillCatalogPort / Application | `PiInventorySkill[]`                                   | identity, name, filePath, scope, source                                                                      |
| C5  | Project trust                     | `ctx.isProjectTrusted()`                 | ResolveSkills / Registry       | boolean                                                | Valor booleano leído por invocación                                                                          |
| C6  | Context files                     | `event.systemPromptOptions.contextFiles` | MatchEvaluator                 | `contextFilePaths[]`                                   | Rutas absolutas o relativas, validación de pertenencia al proyecto                                           |
| C7  | MatchRule                         | Configuración / UI                       | Domain / Application           | `MatchRule`                                            | mode (`any`/`all`), promptTerms, extensions, pathGlobs, no vacío total                                       |
| C8  | DTO de inyección de prompt        | Application                              | PromptInjectorPort             | `InjectedSkill[]`                                      | effectivePolicy, skill, content, reason                                                                      |
| C9  | Preferencias                      | Configuración persistida                 | Runtime (LoadSkills)           | `Preferences`                                          | `showLoadNotifications` booleano, `softContextWarningCharacters` número finito                               |

## 3. Responsabilidades por capa

| Capa                        | Responsabilidad                                                                                 | Qué NO hace                                                   |
| --------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| **Inbound adapters**        | Leer eventos del host, extraer datos, pasarlos a puertos. No validan contenido de negocio.      | No aplican reglas de dominio, no toman decisiones de policy   |
| **Ports (contratos)**       | Definir la interfaz y el formato esperado de datos.                                             | No implementan validación de negocio                          |
| **Application (use cases)** | Orquestar el flujo, aplicar reglas de negocio (policy resolution, match evaluation).            | No tocan el filesystem directamente, no leen eventos del host |
| **Outbound adapters**       | Leer/escribir filesystem, validar estructura de datos externos, convertir a modelos de dominio. | No contienen lógica de negocio                                |
| **Domain**                  | Modelos puros, validación de invariantes de dominio (policy resolver, match rule validator).    | No importan infraestructura, no leen archivos                 |

## 4. Comportamiento ante validación fallida

Una entrada inválida en cualquier frontera:

1. **Es rechazada explícitamente** con un error tipado (`CorruptConfigurationError`, `ConcurrentConfigurationError`, etc.).
2. **No se convierte silenciosamente** en un valor válido (no `invalid` → `absent`, no `invalid` → `false`).
3. **Se propaga como error** al llamador, que decide cómo manejarlo (log, continuar sin la skill, fallar la operación).
4. **No corrompe el estado existente**: lecturas y escrituras atómicas aseguran que una escritura fallida deja el archivo original intacto.

Ejemplo concreto (P1.5): un `disable-model-invocation: 1` en un SKILL.md produce `{ kind: "invalid" }`, que el adaptador del registro traduce a `disableModelInvocation: true` (bloquea auto-invocación). Nunca se convierte en `absent` ni en `false`.

## 5. Evitar duplicación de tipos y esquemas

- Los tipos TypeScript se definen una vez en `src/domain/` o `src/application/ports/`.
- Los adaptadores importan esos tipos; no los redeclaran.
- Los puertos declaran los contratos; los adaptadores los implementan.
- No existen tipos duplicados que representen el mismo contrato en dos capas.

## 6. Preparación para Zod (fase futura)

La incorporación de Zod como librería de validación runtime está planeada para una fase posterior. Esta arquitectura está preparada para ello sin requerir rediseño:

| Aspecto                       | Estado actual                        | Futuro con Zod                               |
| ----------------------------- | ------------------------------------ | -------------------------------------------- |
| Fuente de verdad de contratos | Tipos TypeScript manuales            | Schemas Zod + `z.infer` para tipos TS        |
| Validación en fronteras       | Validadores específicos por frontera | `schema.parse()` en los adaptadores outbound |
| DTOs de inyección             | Interfaces TypeScript                | `z.infer<typeof schema>`                     |
| Errores de validación         | Errores tipados manuales             | `ZodError` mapeado a errores del dominio     |
| Configuración persistida      | `validateConfig()` manual            | Schema Zod para `AutoLoaderConfig`           |
| Frontmatter                   | Parser específico                    | Schema Zod para frontmatter SKILL.md         |

**Reglas para la adopción futura:**

- Zod **no se añade al Domain layer**. Los modelos de dominio permanecen puros (sin dependencia de Zod).
- Los schemas Zod viven en los **outbound adapters** (fronteras de confianza).
- `z.infer` se usa para derivar tipos TypeScript, evitando duplicación manual.
- Los tests actuales pueden evolucionar a contract tests basados en schemas sin cambiar la estructura de pruebas.
- No se introduce una abstracción genérica `Schema<T>` para aparentar que Zod ya está integrado.

## 7. Inventario de contratos críticos

| Contrato                 | Archivo de definición                             | Archivo de validación                                                                                              | Pruebas                                                              |
| ------------------------ | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| `AutoLoaderConfig`       | `src/application/ports/config-repository.port.ts` | `src/adapters/outbound/filesystem/config-repository.adapter.ts` (`validateConfig`)                                 | `tests/integration/adapters/filesystem-config-repository.test.ts`    |
| `DisableModelInvocation` | `src/domain/value-objects/match-rule.ts`          | `src/adapters/outbound/gentle-shell/registry.adapter.ts` (`readDisableModelInvocation`)                            | `tests/integration/adapters/gentle-shell-registry.test.ts` (F01-F28) |
| `MatchRule`              | `src/domain/value-objects/match-rule.ts`          | `src/domain/value-objects/match-rule.ts` (`validateMatchRule`)                                                     | `tests/unit/domain/match-rule.test.ts`                               |
| `PiInventorySkill`       | `src/application/ports/skill-catalog.port.ts`     | Validación explícita vía `isPiInventorySkill()` (rejects null, whitespace-only, wrong types, invalid scope/origin) | `tests/unit/application/skill-catalog-port.test.ts` (C1-01 to C1-24) |
| `Preferences`            | `src/domain/value-objects/autoloader-config.ts`   | `src/adapters/outbound/filesystem/config-repository.adapter.ts`                                                    | `tests/unit/application/lifecycle-handler.test.ts` (R4)              |
| `SkillConfig`            | `src/application/ports/config-repository.port.ts` | `src/adapters/outbound/filesystem/config-repository.adapter.ts`                                                    | `tests/integration/adapters/filesystem-config-repository.test.ts`    |

## 8. Criterios de aceptación

- [ ] Toda frontera de confianza tiene un contrato explícito documentado arriba.
- [ ] Los datos externos son validados antes de entrar a Application/Domain.
- [ ] Ningún valor inválido se convierte silenciosamente en válido (no `invalid` → `absent`).
- [ ] Los errores de validación son explícitos y observables.
- [ ] No hay tipos duplicados para el mismo contrato.
- [ ] La arquitectura permite incorporar Zod sin rediseñar capas.
- [ ] Zod no es una dependencia de producción en esta fase.
