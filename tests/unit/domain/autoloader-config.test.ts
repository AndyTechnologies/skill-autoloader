/* eslint-disable */
// Mocks with intentional `any` to simulate port adapters without typing every field.

import { describe, expect, it } from "bun:test";
import {
  AUTOLOADER_SCHEMA_VERSION,
  initialAutoLoaderConfig,
} from "../../../src/domain/value-objects/autoloader-config.ts";

describe("AUTOLOADER_SCHEMA_VERSION", () => {
  it("is 1", () => {
    expect(AUTOLOADER_SCHEMA_VERSION).toBe(1);
  });
});

describe("initialAutoLoaderConfig", () => {
  it("returns the default shape", () => {
    const config = initialAutoLoaderConfig();
    expect(config.schemaVersion).toBe(1);
    expect(config.defaultPolicy).toBe("optional");
    expect(config.onboarding).toEqual({ completed: false, dismissed: false });
    expect(config.skills).toEqual({});
    expect(config.preferences).toEqual({
      showLoadNotifications: true,
      softContextWarningCharacters: 50000,
    });
  });
});

/* eslint-enable */
