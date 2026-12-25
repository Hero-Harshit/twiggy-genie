import { getDb } from '@twiggy/db';
import { TwiggyService } from '@twiggy/core';

let _service: TwiggyService | undefined;

export function getService(): TwiggyService {
  if (!_service) {
    _service = new TwiggyService(getDb());
  }
  return _service;
}

export const AUTH_COOKIE_NAME = 'twiggy_token';
