import type { FlightServiceRecord, Lead } from '../types/domain';

export function normalizePhone(phone: string): string {
  return phone.replace(/\D/g, '').slice(-10);
}

export function detectDuplicateLeads(
  leads: Lead[],
  phone: string,
  email: string,
  excludeId?: string
): Lead[] {
  const normPhone = normalizePhone(phone);
  const normEmail = email.trim().toLowerCase();

  return leads.filter((lead) => {
    if (excludeId && lead.id === excludeId) return false;
    const matchPhone = normPhone.length >= 8 && normalizePhone(lead.phone) === normPhone;
    const matchEmail = normEmail.length > 3 && lead.email.trim().toLowerCase() === normEmail;
    return matchPhone || matchEmail;
  });
}

export function normalizeTicketNo(ticketNo: string): string {
  return ticketNo.replace(/[^0-9]/g, '');
}

export function isValid13DigitTicket(ticketNo: string): boolean {
  return normalizeTicketNo(ticketNo).length === 13;
}

export function checkDuplicateTicket(
  flights: FlightServiceRecord[],
  ticketNo: string,
  excludeId?: string
): FlightServiceRecord | undefined {
  const clean = normalizeTicketNo(ticketNo);
  if (clean.length !== 13) return undefined;
  return flights.find(
    (f) => f.id !== excludeId && normalizeTicketNo(f.ticketNo) === clean
  );
}

export function isValidIndianGSTIN(gstin: string): boolean {
  const clean = gstin.trim().toUpperCase();
  if (!clean) return false;
  return /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(clean);
}

export function extractStateCodeFromGSTIN(gstin: string): string | null {
  const clean = gstin.trim().toUpperCase();
  if (!isValidIndianGSTIN(clean)) return null;
  return clean.slice(0, 2);
}

export function isValidPNR(pnr: string): boolean {
  const clean = pnr.trim().toUpperCase();
  return /^[A-Z0-9]{5,8}$/.test(clean);
}

export function isValidEmail(email: string): boolean {
  const clean = email.trim();
  if (!clean) return true; // optional unless enforced
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean);
}

export function isValidPhone(phone: string): boolean {
  const digits = phone.replace(/\D/g, '');
  return digits.length >= 10 && digits.length <= 15;
}

export interface PassportValidityResult {
  valid: boolean;
  daysRemaining: number;
  reason?: string;
}

/**
 * Checks the international 6-month (180-day) passport validity rule against a travel date.
 */
export function checkPassportSixMonthValidity(
  passportExpiryISO: string,
  travelDateISO: string
): PassportValidityResult {
  if (!passportExpiryISO || !travelDateISO) {
    return { valid: true, daysRemaining: 365 };
  }
  const exp = new Date(`${passportExpiryISO}T00:00:00`);
  const trv = new Date(`${travelDateISO}T00:00:00`);
  if (Number.isNaN(exp.getTime()) || Number.isNaN(trv.getTime())) {
    return { valid: false, daysRemaining: 0, reason: 'Invalid passport expiry or travel date format' };
  }
  const daysRemaining = Math.round((exp.getTime() - trv.getTime()) / (1000 * 60 * 60 * 24));
  if (daysRemaining < 0) {
    return { valid: false, daysRemaining, reason: 'Passport is already expired before travel date' };
  }
  if (daysRemaining < 180) {
    return {
      valid: false,
      daysRemaining,
      reason: `Passport expires in ${daysRemaining} days from travel date (< 180-day embassy rule)`,
    };
  }
  return { valid: true, daysRemaining };
}

export function isDateOrderValid(startISO: string, endISO: string, allowEqual = true): boolean {
  if (!startISO || !endISO) return true;
  const s = new Date(`${startISO}T00:00:00`).getTime();
  const e = new Date(`${endISO}T00:00:00`).getTime();
  if (Number.isNaN(s) || Number.isNaN(e)) return false;
  return allowEqual ? e >= s : e > s;
}

export function isValidPassportNo(passportNo: string): boolean {
  const clean = passportNo.trim().toUpperCase();
  if (!clean || clean === 'PENDING') return false;
  return /^[A-Z0-9]{6,12}$/.test(clean);
}

export function isValidIndianIFSC(ifsc: string): boolean {
  const clean = ifsc.trim().toUpperCase();
  if (!clean) return false;
  return /^[A-Z]{4}0[A-Z0-9]{6}$/.test(clean);
}

/**
 * Generates collision-proof sequential document codes like INV-2026-0103, QT-2026-0303, BK-2026-0416.
 * Scans all existing codes with the given prefix and returns max(startSeq - 1, maxFound) + 1.
 */
export function nextSequenceCode(
  existingCodes: string[],
  prefix: string,
  startSeq: number,
  padLength = 4
): string {
  const existingSet = new Set(existingCodes);
  let maxNum = startSeq - 1;
  for (const code of existingCodes) {
    if (code.startsWith(prefix)) {
      const tail = code.slice(prefix.length);
      const parsed = Number.parseInt(tail, 10);
      if (Number.isFinite(parsed) && parsed > maxNum) {
        maxNum = parsed;
      }
    }
  }
  let nextNum = maxNum + 1;
  let candidate = `${prefix}${String(nextNum).padStart(padLength, '0')}`;
  while (existingSet.has(candidate)) {
    nextNum += 1;
    candidate = `${prefix}${String(nextNum).padStart(padLength, '0')}`;
  }
  return candidate;
}


