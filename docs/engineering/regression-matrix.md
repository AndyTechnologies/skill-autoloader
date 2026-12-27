# Matriz de Regresión y Trazabilidad

Esta matriz vincula cada defecto identificado con su causa raíz, código de producción, pruebas de regresión y estado final.

## 1. Matriz de trazabilidad

| ID            | Unidad                      | Integración                      | Escenario crítico                                            | Pruebas                                                                                                                                      | Estado         |
| ------------- | --------------------------- | -------------------------------- | ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| **P1.5**      | Parser frontmatter          | Registry + ResolveSkills         | Valor inválido nunca habilita auto-invocación                | `tests/integration/adapters/gentle-shell-registry.test.ts` (F01-F28) + `tests/unit/domain/match-rule.test.ts` (DMI-01 to DMI-07)             | ✅ Resuelto    |
| **P1.5-DMI**  | `shouldBlockAutoInvocation` | PolicyResolver + LoadSkills      | `invalid` y `enabled` bloquean auto-invocación (fail-closed) | `tests/unit/domain/match-rule.test.ts` (DMI-01 to DMI-07)                                                                                    | ✅ Resuelto    |
| **P1.2**      | PathOps / MatchEvaluator    | Lifecycle con paths reales       | Drive/UNC externo y glob `**`                                | `tests/unit/application/match-evaluator.test.ts` (P12-03 a P12-19)                                                                           | ✅ Resuelto    |
| **P1.6**      | Lock / ConfigRepository     | Filesystem real                  | Updates concurrentes sin pérdida                             | `tests/integration/adapters/filesystem-config-repository.test.ts` (Case A-F)                                                                 | ✅ Resuelto    |
| **P1.6**      | Operaciones del puerto      | Lifecycle y casos de uso         | Ninguna escritura obsoleta por read+write                    | `tests/unit/application/lifecycle-handler.test.ts`                                                                                           | ✅ Resuelto    |
| **P2.3**      | ManageSkillPolicy           | ConfigRepository + ResolveSkills | Default global no se materializa como override               | `tests/unit/application/manage-skill-policy.test.ts` (P2.3)                                                                                  | ✅ Resuelto    |
| **R1**        | Adaptadores                 | Lifecycle intercalado            | Inventarios separados por sesión                             | `tests/unit/application/lifecycle-handler.test.ts` (S01)                                                                                     | ✅ Resuelto    |
| **R3**        | Trust / contexto            | Lifecycle intercalado            | No contaminación de project trust                            | `tests/unit/application/lifecycle-handler.test.ts` (S02)                                                                                     | ✅ Resuelto    |
| **R4**        | Preferences                 | Flujo runtime                    | Efecto observable (showLoadNotifications)                    | `tests/unit/application/lifecycle-handler.test.ts` (R4)                                                                                      | ✅ Resuelto    |
| **P2.1**      | Prompt adapter              | LoadSkills                       | `effectivePolicy` exacta en prompt                           | `tests/integration/adapters/system-prompt-adapter.test.ts`                                                                                   | ✅ Resuelto    |
| **P2.6**      | Directorios de skills       | Registry real                    | Descubrimiento de cada root soportado                        | `tests/integration/adapters/gentle-shell-registry.test.ts` (P2.6-01 a P26-12)                                                                | ✅ Resuelto    |
| **C1**        | Type guard de inventario    | Container + SkillCatalogPort     | Validación runtime de inventario externo de Pi               | `tests/unit/application/skill-catalog-port.test.ts` (C1-01 to C1-25) + `tests/integration/adapters/session-isolation.test.ts` (C1-23, C1-24) | ✅ Resuelto    |
| **Contracts** | Validadores                 | Fronteras externas               | Input inválido rechazado                                     | `tests/unit/domain/match-rule.test.ts`, contract tests                                                                                       | ✅ Documentado |

## 2. Cobertura por defecto

### P1.5 — Frontmatter fail-closed

| Test ID | Entrada                                | Resultado esperado                  |
| ------- | -------------------------------------- | ----------------------------------- |
| F01     | `true`                                 | `enabled` (bloquea auto-invocación) |
| F02     | `false`                                | `disabled` (no bloquea)             |
| F03     | Propiedad ausente                      | `absent` (default policy aplica)    |
| F04     | Archivo sin frontmatter                | `absent`                            |
| F05     | Delimitadores LF                       | Resultado correcto                  |
| F06     | Delimitadores CRLF                     | Resultado idéntico a LF             |
| F07     | BOM + frontmatter válido               | Resultado correcto                  |
| F09     | Sin delimitador final                  | `invalid`                           |
| F10     | Valor vacío                            | `invalid`                           |
| F11     | Valor `1`                              | `invalid`                           |
| F12     | Valor `0`                              | `invalid`                           |
| F13     | Valor `null`                           | `invalid`                           |
| F14     | Valor `42`                             | `invalid`                           |
| F15     | Valor entrecomillado `"true"`          | `invalid`                           |
| F17     | Clave duplicada                        | `invalid`                           |
| F19     | Comentario de línea completa           | Parsing correcto                    |
| F20     | Comentario inline después del booleano | Parsing correcto                    |
| F21     | `#` dentro de valor entrecomillado     | No se trata como comentario         |
| F22     | Otra clave con `true`                  | No afecta disable-model-invocation  |
| F23     | Clave fuera del frontmatter            | No se interpreta                    |
| F28     | Error de parsing general               | `invalid`                           |

### P1.2 — Aislamiento de volúmenes Windows

| Test ID | Root               | Archivo                        | Glob     | Resultado                          |
| ------- | ------------------ | ------------------------------ | -------- | ---------------------------------- |
| P12-03  | `C:\workspace`     | `D:\workspace\src\a.ts`        | `**`     | false                              |
| P12-04  | `C:\workspace`     | `D:\workspace\src\a.ts`        | `src/**` | false                              |
| P12-08  | `\\srv\share\repo` | `\\other\share\repo\src\a.ts`  | `**`     | false                              |
| P12-09  | `\\srv\share\repo` | `\\srv\other\repo\src\a.ts`    | `**`     | false                              |
| P12-10  | `\\srv\share\repo` | `\\srv\share\repo2\src\a.ts`   | `**`     | false                              |
| P12-11  | `C:\workspace`     | `c:\workspace\src\a.ts`        | `**`     | true (mismo drive, diferente case) |
| P12-12  | `/workspace`       | `/workspace/src/a.ts`          | `**`     | true                               |
| P12-13  | `/workspace`       | `/other/src/a.ts`              | `**`     | false                              |
| P12-14  | `/workspace`       | `/workspace-other/src/a.ts`    | `**`     | false                              |
| P12-16  | `C:\workspace`     | `C:\workspace\..\outside\a.ts` | `**`     | false                              |
| P12-18  | `C:\workspace`     | `/workspace/src/a.ts`          | `**`     | false (POSIX vs Windows)           |
| P12-19  | `/workspace`       | `C:\workspace\src\a.ts`        | `**`     | false (Windows vs POSIX)           |

### P1.5-DMI — shouldBlockAutoInvocation (fail-closed)

| Test ID | Entrada (`dmi.kind`)         | Resultado esperado              |
| ------- | ---------------------------- | ------------------------------- |
| DMI-01  | `enabled`                    | `true` (bloquea)                |
| DMI-02  | `disabled`                   | `false`                         |
| DMI-03  | `absent`                     | `false`                         |
| DMI-04  | `invalid`                    | `true` (bloquea)                |
| DMI-05  | `invalid` (dup f/t)          | `true` (bloquea)                |
| DMI-06  | `invalid` + default `always` | `true` (suprime auto)           |
| DMI-07  | `invalid` + default `match`  | `true` (no habilita silenciosa) |

### P1.6 — Persistencia atómica

| Test ID | Escenario                                        | Resultado esperado           |
| ------- | ------------------------------------------------ | ---------------------------- |
| Case A  | Dos instancias, misma archivo, concurrent writes | Exactly one succeeds         |
| Case B  | Same instance, same snapshot                     | No silent overwrite          |
| Case C  | Simultaneous initializeIfMissing                 | Exactly one creates          |
| Case D  | Write failure                                    | Lock released, no corruption |
| Case E  | Same path serializes                             | Lock keyed by configPath     |
| Case F  | External modification between read and write     | Conflict detected            |

### P2.3 — defaultPolicy preservation

| Test ID | Estado inicial | Operación | Resultado esperado |
|---------|---------------|-------------|
| MP01 | Default `always`, sin policy individual | Añadir MatchRule → no se crea override individual |
| MP02 | Default `never`, sin policy individual | Añadir MatchRule → no se crea override individual |
| MP03 | Default `optional`, sin policy individual | Añadir MatchRule → no se crea override individual |
| MP04 | Default `always`, sin policy individual | Cambiar global a `never` después → skill resuelve `never` |
| MP05 | Default `never`, sin policy individual | Cambiar global a `always` después → skill resuelve `always` |
| MP06 | Policy individual `always` | Modificar MatchRule → sigue siendo `always` |
| MP07 | Policy individual `never` | Modificar MatchRule → sigue siendo `never` |
| MP08 | Policy individual `optional` | Modificar MatchRule → sigue siendo `optional` |
| MP09 | MatchRule existente | Actualizar MatchRule → solo cambia MatchRule |
| MP10 | Skill sin configuración | Añadir MatchRule → se crea configuración mínima correcta |
| MP11 | Skill con `disableModelInvocation` | Modificar MatchRule → se conserva el flag |
| MP12 | Dos MatchRule updates concurrentes | Actualizar diferentes reglas → no se pierden cambios |
| MP13 | Cambio global concurrente | Actualizar MatchRule → se conserva la ausencia de override |
| MP14 | Policy individual concurrente | Actualizar MatchRule → la policy explícita reciente sobrevive |
| MP15 | Configuración persistida anterior | Cargar configuración → sigue siendo compatible |

### R1/R3 — Aislamiento de sesiones

| Test ID | Caso                                                    | Resultado                                            |
| ------- | ------------------------------------------------------- | ---------------------------------------------------- |
| S01     | Dos sesiones con diferentes injectories                 | Cada una ve sus propias secciones, sin contaminación |
| S02     | Cada lifecycle instance usa su propio config repository | Sin estado compartido                                |

### R4 — Preferencias con efecto runtime

| Test ID | Caso                                              | Resultado esperado                                   |
| ------- | ------------------------------------------------- | ---------------------------------------------------- |
| R4-01   | `showLoadNotifications: true`                     | `logger.info` se llama con notificación de carga     |
| R4-02   | `showLoadNotifications: false`                    | `logger.info` NO se llama para notificación de carga |
| R4-03   | No skills cargados, `showLoadNotifications: true` | No se emite notificación                             |
| R4-04   | `notify()` lanza excepción                        | Las skills siguen cargándose e inyectándose          |

### P2.1 — Propagación de effectivePolicy

| Test ID | Caso                                                 | Resultado esperado                   |
| ------- | ---------------------------------------------------- | ------------------------------------ |
| P2.1-01 | Skill con `effectivePolicy: always`                  | Prompt contiene `- policy: always`   |
| P2.1-02 | Skill con `effectivePolicy: optional`                | Prompt contiene `- policy: optional` |
| P2.1-03 | Skill con `effectivePolicy: never`                   | Prompt contiene `- policy: never`    |
| P2.1-04 | `skill.policy: always` pero `effectivePolicy: never` | Prompt muestra `never`, no `always`  |

### P2.6 — Directorios de skills

| Test ID | Caso                        | Resultado esperado                                                                                                 |
| ------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| P2.6-01 | `userSkillDirs({})`         | Incluye `.gemini/skills`, `.gemini/config/skills`, `.gemini/antigravity/*/skills`, `.codex/skills`; sin duplicados |
| P2.6-02 | `codexHome` inyectado       | Se añade `codexHome/skills` a `userSkillDirs()`                                                                    |
| P2.6-03 | Skills en project roots     | Descubrimiento incluido                                                                                            |
| P2.6-04 | Skills en user roots reales | Descubrimiento verificado con filesystem real en temp home (sin tocar HOME real)                                   |
| P26-05  | antigravity-cli skills root | Descubierto correctamente                                                                                          |
| P26-06  | `.codex/skills` fallback    | Usado cuando `CODEX_HOME` no está definido                                                                         |
| P26-07  | `CODEX_HOME/skills`         | Usado cuando `CODEX_HOME` está definido; no se añade `.codex/skills`                                               |
| P26-08  | Directorio inexistente      | No falla                                                                                                           |
| P26-09  | Directorio vacío            | No produce skills                                                                                                  |
| P26-10  | Skill duplicada entre roots | Se deduplica                                                                                                       |
| P26-10  | Symlink exterior            | No permite escapar del allowlist                                                                                   |
| P26-11  | Scope correcto              | Las rutas se clasifican con el scope correcto                                                                      |
| P26-12  | Temporales limpiados        | `finally` elimina todos los temporales incluso si falla                                                            |

### C1 — Type guard de inventario externo de Pi

| Test ID | Caso                                 | Resultado esperado                                |
| ------- | ------------------------------------ | ------------------------------------------------- |
| C1-01   | Skill válido de Pi inventory         | `isPiInventorySkill()` returns `true`             |
| C1-02   | Skill con campo faltante (`name`)    | `isPiInventorySkill()` returns `false`            |
| C1-03   | Skill con `scope` nulo o desconocido | `isPiInventorySkill()` returns `false`            |
| C1-04   | Array mixto (válidos e inválidos)    | `filter(isPiInventorySkill)` retorna solo válidos |

## 3. Criterios de aceptación globales

- Cada defecto tiene al menos una prueba de regresión directa que fallaría con la implementación anterior.
- Todas las pruebas son deterministas (no usan `setTimeout`, `sleep` ni esperas arbitrarias).
- Las pruebas de concurrencia usan barreras explícitas (`deferred()`).
- Las pruebas ejercitan el código real de producción (no mocks que repliquen la implementación).
- Coverage de líneas, funciones y ramas cumple los thresholds de CI (80% líneas, 75% funciones por archivo).

## 4. Carencias de cobertura restantes

- **Multi-process locking**: Documentado como límite conocido (solo intra-proceso). No se implementó locking entre procesos por falta de verificación de portabilidad en Windows/macOS.
- **E2E con hosts reales (Pi TUI, gentle-shell TUI, gpui)**: No se pueden ejecutar sin entornos de host reales. Los tests de contrato verifican la interfaz, no el comportamiento en host real.
- **`softContextWarningCharacters`**: Validado en config pero su efecto runtime requiere información de ventana de contexto no disponible en esta fase. Documentado como diferido.
