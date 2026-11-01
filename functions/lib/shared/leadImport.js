// Reads a lead spreadsheet downloaded from Meta (Leads Center in Business Suite,
// or an Ads Manager export) into rows ready for saveLead. Meta's files vary: comma
// or tab separated, phone numbers starting "p:", ids starting "l:", and a
// question column per form field. This copes with all of those.
import { keenFromAnswer, KEEN_QUESTION, TIME_QUESTION } from './leads.js';
// A small delimited-text parser that understands quoted fields and quoted line breaks.
export function parseDelimited(text) {
    const clean = text.replace(/^\uFEFF/, '');
    const firstLine = clean.split(/\r?\n/, 1)[0] || '';
    const delimiter = (firstLine.match(/\t/g) || []).length > (firstLine.match(/,/g) || []).length ? '\t' : ',';
    const rows = [];
    let row = [], field = '', quoted = false;
    for (let i = 0; i < clean.length; i++) {
        const char = clean[i];
        if (quoted) {
            if (char === '"') {
                if (clean[i + 1] === '"') {
                    field += '"';
                    i++;
                }
                else
                    quoted = false;
            }
            else
                field += char;
        }
        else if (char === '"')
            quoted = true;
        else if (char === delimiter) {
            row.push(field);
            field = '';
        }
        else if (char === '\n' || char === '\r') {
            if (char === '\r' && clean[i + 1] === '\n')
                i++;
            row.push(field);
            field = '';
            if (row.some(cell => cell.trim()))
                rows.push(row);
            row = [];
        }
        else
            field += char;
    }
    row.push(field);
    if (row.some(cell => cell.trim()))
        rows.push(row);
    return rows;
}
const key = (header) => header.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
const titleCase = (value) => value.trim().toLowerCase().replace(/(^|[\s'-])([a-z])/g, (_, gap, letter) => gap + letter.toUpperCase());
function parseDate(value) {
    const text = value.trim();
    if (!text)
        return null;
    const uk = text.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{4})(?:[ T](\d{1,2}):(\d{2}))?/);
    const parsed = uk ? Date.UTC(Number(uk[3]), Number(uk[2]) - 1, Number(uk[1]), Number(uk[4] || 0), Number(uk[5] || 0)) : Date.parse(text);
    return Number.isFinite(parsed) && parsed > 0 && parsed <= Date.now() + 86400000 ? parsed : null;
}
const GOAL_HEADER = /goal|looking|interest|want|main|train|fitness|help|^(what|how|which|why|do|are|would|when|where|is|can)_/;
export function parseLeadFile(text) {
    const rows = parseDelimited(text);
    if (rows.length < 2)
        return { leads: [], skipped: 0, problem: 'That file has no leads in it.' };
    const headers = rows[0].map(key);
    const col = (...names) => headers.findIndex(header => names.includes(header));
    const at = {
        first: col('first_name', 'firstname', 'first'), last: col('last_name', 'lastname', 'surname', 'last'), full: col('full_name', 'name'),
        email: col('email', 'email_address', 'e_mail'), phone: col('phone_number', 'phone', 'mobile', 'mobile_number', 'telephone'),
        id: col('id', 'lead_id', 'leadgen_id'), created: col('created_time', 'created', 'date', 'date_created', 'time'),
        campaign: col('campaign_name', 'campaign'), ad: col('ad_name', 'ad'), form: col('form_name', 'form'),
    };
    if (at.email < 0 && at.phone < 0)
        return { leads: [], skipped: 0, problem: 'I could not find an email or phone column in that file.' };
    const keenAt = headers.findIndex(header => KEEN_QUESTION.test(header)), timeAt = headers.findIndex(header => TIME_QUESTION.test(header));
    const goalColumns = headers.map((header, index) => ({ header, index })).filter(({ header, index }) => GOAL_HEADER.test(header) && !/^(ad|adset|campaign|form)_/.test(header) && index !== keenAt && index !== timeAt);
    const cell = (row, index) => (index >= 0 ? String(row[index] ?? '').trim() : '');
    const leads = [];
    let skipped = 0;
    for (const row of rows.slice(1)) {
        let firstName = cell(row, at.first), lastName = cell(row, at.last);
        const full = cell(row, at.full);
        if (!firstName && full) {
            const [head, ...rest] = full.split(/\s+/);
            firstName = head || '';
            lastName = lastName || rest.join(' ');
        }
        const email = cell(row, at.email).toLowerCase(), phone = cell(row, at.phone).replace(/^p:/i, '').trim();
        if (!firstName || (!email && !phone)) {
            skipped++;
            continue;
        }
        leads.push({
            firstName: titleCase(firstName), lastName: titleCase(lastName), email, phone,
            goal: goalColumns.map(({ index }) => cell(row, index).replace(/_/g, ' ')).filter(Boolean).join(', '),
            keenness: keenAt >= 0 ? keenFromAnswer(cell(row, keenAt)) : '', bestTime: timeAt >= 0 ? cell(row, timeAt).replace(/_/g, ' ') : '',
            campaign: cell(row, at.campaign), adName: cell(row, at.ad), formName: cell(row, at.form),
            metaLeadId: cell(row, at.id).replace(/^l:/i, '').replace(/[^0-9A-Za-z_-]/g, ''), createdAtMs: parseDate(cell(row, at.created)),
        });
    }
    return { leads, skipped };
}
