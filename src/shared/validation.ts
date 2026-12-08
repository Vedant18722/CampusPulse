import type { PriorityConfig } from './types';

export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const INSTITUTION_CODE_REGEX = /^[A-Za-z0-9_-]{2,32}$/;

export function isValidEmail(email: string): boolean {
  const trimmed = email.trim();
  if (!trimmed || trimmed.length > 150) return false;
  return EMAIL_REGEX.test(trimmed);
}

export interface PasswordValidationResult {
  valid: boolean;
  strength: 'weak' | 'fair' | 'strong';
  message: string;
}

export function validatePasswordStrength(password: string): PasswordValidationResult {
  if (!password || password.length < 8) {
    return {
      valid: false,
      strength: 'weak',
      message: 'Password must be at least 8 characters long.',
    };
  }
  if (password.length > 128) {
    return {
      valid: false,
      strength: 'weak',
      message: 'Password must be 128 characters or fewer.',
    };
  }
  const hasLetter = /[A-Za-z]/.test(password);
  const hasNumber = /\d/.test(password);
  const hasSpecial = /[^A-Za-z0-9]/.test(password);
  const hasUpperAndLower = /[a-z]/.test(password) && /[A-Z]/.test(password);

  if (!hasLetter || !hasNumber) {
    return {
      valid: false,
      strength: 'weak',
      message: 'Password must include at least one letter and one number.',
    };
  }

  if (password.length >= 10 && (hasSpecial || hasUpperAndLower)) {
    return {
      valid: true,
      strength: 'strong',
      message: 'Strong password.',
    };
  }

  return {
    valid: true,
    strength: 'fair',
    message: 'Good password. Add uppercase letters or symbols for extra strength.',
  };
}

export function validateInstitutionCodeFormat(code: string): boolean {
  return INSTITUTION_CODE_REGEX.test(code.trim());
}

export function validatePriorityThresholds(config: PriorityConfig): string | null {
  if (config.criticalThreshold <= config.highThreshold) {
    return 'Critical threshold must be greater than High threshold.';
  }
  if (config.highThreshold <= config.mediumThreshold) {
    return 'High threshold must be greater than Medium threshold.';
  }
  if (config.criticalSlaHours < 1 || config.highSlaHours < 2 || config.mediumSlaHours < 4 || config.lowSlaHours < 12) {
    return 'SLA hours must be positive and within allowed operational limits.';
  }
  return null;
}
