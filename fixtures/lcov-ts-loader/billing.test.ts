import { test } from 'node:test';
import { chargeCard, refund, Ledger } from './billing';
test('charge', () => { chargeCard(1); refund(1); new Ledger().record(1); });
