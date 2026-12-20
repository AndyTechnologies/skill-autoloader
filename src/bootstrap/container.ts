/**
 * Container — explicit composition root (S11).
 *
 * Builds: Pi Extension Adapter -> Application Use Cases -> Domain Services ->
 * Ports -> Adapters. No DI container; constructor injection only.
 */
export class Container {
  constructor() {
    // Dependencies are wired here once the Pi ExtensionAPI is available.
  }

  build(): void {
    // Composition happens in the PiExtensionAdapter after ExtensionAPI is resolved.
  }
}
