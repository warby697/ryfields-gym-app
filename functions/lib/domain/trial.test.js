import { describe, expect, it } from 'vitest';
import { leadStatusFromMember } from '../shared/leads.js';
import { canStartTrial, trialEndsAtFrom, trialState, TRIAL_DAYS } from './trial.js';
const at = (ms) => ({ toMillis: () => ms });
const NOW = Date.UTC(2026, 10, 10, 12, 0);
const DAY = 86400000;
describe('the free week', () => {
    it('lasts seven days', () => {
        expect(TRIAL_DAYS).toBe(7);
        expect(trialEndsAtFrom(NOW)).toBe(NOW + 7 * DAY);
    });
    it('knows whether a week is under way, finished, or never started', () => {
        expect(trialState({}, NOW)).toBe('none');
        expect(trialState({ trialStartedAt: at(NOW - DAY), trialEndsAt: at(NOW + 6 * DAY) }, NOW)).toBe('active');
        expect(trialState({ trialStartedAt: at(NOW - 8 * DAY), trialEndsAt: at(NOW - DAY) }, NOW)).toBe('ended');
        expect(trialState({ trialStartedAt: at(NOW), trialEndsAt: at(NOW) }, NOW)).toBe('ended');
    });
    it('is open to brand new accounts, once', () => {
        expect(canStartTrial({ membershipStatus: undefined, trialEligible: true }).ok).toBe(true);
        expect(canStartTrial({ membershipStatus: 'none', trialEligible: true }).ok).toBe(true);
        expect(canStartTrial({ membershipStatus: 'none', trialEligible: true, trialStartedAt: at(NOW) }).ok).toBe(false);
    });
    it('is not for anyone who pays, is paused, is about to pay, or has left', () => {
        for (const membershipStatus of ['active', 'payment_failed', 'pending_payment', 'suspended', 'cancelled'])
            expect(canStartTrial({ membershipStatus, trialEligible: true }).ok).toBe(false);
    });
    it('is only for people who came through the ads or were offered it', () => {
        expect(canStartTrial({ membershipStatus: 'none' }).ok).toBe(false);
        expect(canStartTrial({ membershipStatus: 'none', trialEligible: false }).ok).toBe(false);
        expect(canStartTrial({ membershipStatus: 'none', trialEligible: 'yes' }).ok).toBe(false);
    });
});
describe('what a lead becomes', () => {
    it('stays a lead if they only registered', () => {
        expect(leadStatusFromMember({ membershipStatus: 'none' })).toBeNull();
    });
    it('moves to trial when they start the free week', () => {
        expect(leadStatusFromMember({ membershipStatus: 'none', trialStartedAt: at(NOW) })).toBe('trial');
    });
    it('is joined once they pay, even if the free week came first', () => {
        expect(leadStatusFromMember({ membershipStatus: 'active', trialStartedAt: at(NOW) })).toBe('joined');
        expect(leadStatusFromMember({ membershipStatus: 'pending_payment', cardFirstMonthPaidAt: at(NOW) })).toBe('joined');
    });
});
