import { describe, expect, it } from 'vitest';
import { leadMessage } from './leadMessages.js';
import { channelsFor, nextAction } from './leadFollowUp.js';
import { smsText } from './leadSms.js';
const DAY = 86400000;
const created = Date.UTC(2026, 10, 2, 10, 0);
const lead = (over = {}) => ({ status: 'new', optedOut: false, alreadyMemberId: null, email: 'a@b.com', mobile: null, createdAt: created, followUpStep: 0, followUpFailures: 0, ...over });
describe('nextAction', () => {
    it('sends the first email straight away', () => {
        expect(nextAction(lead(), created + 60_000)).toEqual({ step: 0, action: 'send' });
    });
    it('waits until day 2 for the second', () => {
        expect(nextAction(lead({ followUpStep: 1 }), created + DAY)).toBeNull();
        expect(nextAction(lead({ followUpStep: 1 }), created + 2 * DAY + 60_000)).toEqual({ step: 1, action: 'send' });
    });
    it('stops after the fourth email', () => {
        expect(nextAction(lead({ followUpStep: 4 }), created + 30 * DAY)).toBeNull();
    });
    it('stops once staff have been in touch or the lead has moved on', () => {
        for (const status of ['contacted', 'booked', 'trial', 'joined', 'lost'])
            expect(nextAction(lead({ status }), created + 60_000)).toBeNull();
    });
    it('never emails someone who opted out, is already a member, or has no email', () => {
        expect(nextAction(lead({ optedOut: true }), created + 60_000)).toBeNull();
        expect(nextAction(lead({ alreadyMemberId: 'abc' }), created + 60_000)).toBeNull();
        expect(nextAction(lead({ email: '' }), created + 60_000)).toBeNull();
    });
    it('gives up after three failed sends', () => {
        expect(nextAction(lead({ followUpFailures: 3 }), created + 60_000)).toBeNull();
    });
    it('skips a step that is days overdue instead of sending it late', () => {
        expect(nextAction(lead(), created + 5 * DAY)).toEqual({ step: 0, action: 'skip' });
    });
});
describe('leadMessage', () => {
    it('uses the first name and goal, and no em dashes', () => {
        for (let step = 0; step < 4; step++) {
            const message = leadMessage(step, { firstName: 'Sam', goal: 'Build strength', offer: 'a free trial' });
            expect(message.text).toContain('Hi Sam');
            expect(message.subject + message.text).not.toContain('—');
        }
        expect(leadMessage(0, { firstName: 'Sam', goal: 'Build strength', offer: 'a free trial' }).text).toContain('build strength');
    });
    it('copes with no name or goal', () => {
        const message = leadMessage(0, { firstName: '', goal: '', offer: '' });
        expect(message.text).toContain('Hi there');
        expect(message.text).toContain('a free trial');
    });
});
describe('requireLeadsAccess', () => {
    const as = (role) => ({ auth: role === undefined ? null : { uid: 'u', token: { role } } });
    it('lets staff, admin and sales in', async () => {
        const { requireLeadsAccess } = await import('./auth.js');
        for (const role of ['staff', 'admin', 'sales'])
            expect(requireLeadsAccess(as(role))).toBe(role);
    });
    it('keeps members, instructors, kiosks and strangers out', async () => {
        const { requireLeadsAccess } = await import('./auth.js');
        for (const role of ['member', 'instructor', 'kiosk', ''])
            expect(() => requireLeadsAccess(as(role))).toThrow();
        expect(() => requireLeadsAccess(as())).toThrow();
    });
    it('does not give the sales role any other staff power', async () => {
        const { requireStaff, requireAdmin, requireClassStaff } = await import('./auth.js');
        expect(() => requireStaff(as('sales'))).toThrow();
        expect(() => requireAdmin(as('sales'))).toThrow();
        expect(() => requireClassStaff(as('sales'))).toThrow();
    });
});
describe('join link', () => {
    it('goes into the later emails when given, and not the first', () => {
        const input = { firstName: 'Sam', goal: '', offer: 'a free trial', joinUrl: 'https://app.example.com/register' };
        expect(leadMessage(0, input).text).not.toContain('register');
        for (const step of [1, 2, 3])
            expect(leadMessage(step, input).text).toContain('https://app.example.com/register');
        for (const step of [1, 2, 3])
            expect(leadMessage(step, { ...input, joinUrl: undefined }).text).not.toContain('sign up online');
    });
});
describe('texts', () => {
    const both = { email: 'a@b.com', mobile: '447700900123' };
    it('sends a text on steps 0 and 2 when there is an email too, and the email carries the rest', () => {
        expect(channelsFor(both, 0, true)).toEqual({ email: true, sms: true });
        expect(channelsFor(both, 1, true)).toEqual({ email: true, sms: false });
        expect(channelsFor(both, 2, true)).toEqual({ email: true, sms: true });
        expect(channelsFor(both, 3, true)).toEqual({ email: true, sms: false });
    });
    it('texts every step when the mobile is all we have', () => {
        for (const step of [0, 1, 2, 3])
            expect(channelsFor({ email: '', mobile: '447700900123' }, step, true)).toEqual({ email: false, sms: true });
    });
    it('never texts when texting is not set up or there is no UK mobile', () => {
        expect(channelsFor(both, 0, false).sms).toBe(false);
        expect(channelsFor({ email: 'a@b.com', mobile: null }, 0, true).sms).toBe(false);
    });
    it('only follows up a mobile-only lead once texting is set up', () => {
        const textOnly = lead({ email: '', mobile: '447700900123' });
        expect(nextAction(textOnly, created + 60_000, false)).toBeNull();
        expect(nextAction(textOnly, created + 60_000, true)).toEqual({ step: 0, action: 'send' });
    });
    it('keeps texts short, signed, and free of em dashes', () => {
        for (let step = 0; step < 4; step++) {
            const text = smsText(step, { firstName: 'Sam', offer: 'a free trial', joinUrl: 'https://app.example.com/register' });
            expect(text).toContain('Reply STOP to opt out.');
            expect(text).toContain('Sam');
            expect(text).not.toContain('—');
            expect(text.length).toBeLessThan(260);
        }
    });
});
