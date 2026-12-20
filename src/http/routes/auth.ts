import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../config/env';
import { ensurePosCustomerLinked } from '../../core/auth/customerSync';
import { generateOpaqueToken, hashToken, signCustomerAccessToken } from '../../core/auth/jwt';
import { verifyAppleIdToken, verifyGoogleIdToken } from '../../core/auth/social';
import { prisma } from '../../db/prisma';
import { AppError, asyncHandler } from '../../lib/errors';

export const authRouter = Router();

const OTP_TTL_MINUTES = 5;
const MAX_OTP_ATTEMPTS = 5;

function normalizePhone(raw: string): string {
  const cleaned = raw.replace(/[\s\-()]/g, '');
  if (!/^\+[1-9]\d{7,14}$/.test(cleaned)) {
    throw new AppError(400, 'INVALID_PHONE', 'Phone must be in E.164 format, e.g. +447700900123.');
  }
  return cleaned;
}

async function issueAuthTokens(userId: string) {
  const [{ accessToken, expiresInSeconds }, rawRefresh] = await Promise.all([
    signCustomerAccessToken(userId),
    Promise.resolve(generateOpaqueToken()),
  ]);

  const refreshExpiresAt = new Date(Date.now() + env.JWT_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000);

  await prisma.refreshToken.create({
    data: {
      userId,
      tokenHash: hashToken(rawRefresh),
      expiresAt: refreshExpiresAt,
    },
  });

  return {
    tokenType: 'Bearer',
    accessToken,
    expiresInSeconds,
    refreshToken: rawRefresh,
  };
}

function serializeUser(user: {
  id: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  authProvider: string | null;
  marketingConsent: boolean;
}) {
  return {
    id: user.id,
    firstName: user.firstName,
    lastName: user.lastName,
    email: user.email,
    phone: user.phone,
    authProvider: user.authProvider,
    marketingConsent: user.marketingConsent,
  };
}

/**
 * POST /api/v1/auth/phone/request-otp
 */
authRouter.post(
  '/phone/request-otp',
  asyncHandler(async (req, res) => {
    const { phone } = z.object({ phone: z.string().min(8) }).parse(req.body);
    const normalized = normalizePhone(phone);

    // 6-digit OTP
    const code = String(crypto.randomInt(100000, 999999));
    const expiresAt = new Date(Date.now() + OTP_TTL_MINUTES * 60 * 1000);

    await prisma.otpChallenge.create({
      data: {
        phone: normalized,
        codeHash: hashToken(code),
        expiresAt,
      },
    });

    // TODO: Plug in Twilio / AWS SNS SMS provider for production.
    console.log(`[auth:otp] ${normalized} -> code ${code} (valid ${OTP_TTL_MINUTES}m)`);

    res.json({
      sent: true,
      expiresInSeconds: OTP_TTL_MINUTES * 60,
      ...(env.NODE_ENV === 'development' ? { devOtp: code } : {}),
    });
  })
);

/**
 * POST /api/v1/auth/phone/verify-otp
 */
authRouter.post(
  '/phone/verify-otp',
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        phone: z.string().min(8),
        code: z.string().length(6),
        firstName: z.string().trim().min(1).max(60).optional(),
        lastName: z.string().trim().min(1).max(60).optional(),
      })
      .parse(req.body);

    const normalized = normalizePhone(body.phone);

    const challenge = await prisma.otpChallenge.findFirst({
      where: {
        phone: normalized,
        consumedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!challenge) {
      throw new AppError(400, 'OTP_EXPIRED_OR_MISSING', 'No active OTP found. Request a new code.');
    }

    if (challenge.attempts >= MAX_OTP_ATTEMPTS) {
      throw new AppError(429, 'OTP_MAX_ATTEMPTS', 'Too many failed attempts. Request a new code.');
    }

    if (challenge.codeHash !== hashToken(body.code)) {
      await prisma.otpChallenge.update({
        where: { id: challenge.id },
        data: { attempts: { increment: 1 } },
      });
      throw new AppError(401, 'INVALID_OTP', 'Incorrect verification code.');
    }

    await prisma.otpChallenge.update({
      where: { id: challenge.id },
      data: { consumedAt: new Date() },
    });

    let user = await prisma.user.findUnique({ where: { phone: normalized } });
    if (!user || user.deletedAt) {
      user = await prisma.user.create({
        data: {
          phone: normalized,
          firstName: body.firstName ?? null,
          lastName: body.lastName ?? null,
          authProvider: 'phone',
          authSubject: normalized,
        },
      });
    } else if (body.firstName && !user.firstName) {
      user = await prisma.user.update({
        where: { id: user.id },
        data: { firstName: body.firstName, lastName: body.lastName ?? user.lastName },
      });
    }

    const [tokens, posCustomerId] = await Promise.all([
      issueAuthTokens(user.id),
      ensurePosCustomerLinked(user.id),
    ]);

    res.json({
      ...tokens,
      user: serializeUser(user),
      posCustomerId,
    });
  })
);

/**
 * POST /api/v1/auth/apple
 */
authRouter.post(
  '/apple',
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        idToken: z.string().min(10),
        firstName: z.string().trim().min(1).max(60).optional(),
        lastName: z.string().trim().min(1).max(60).optional(),
      })
      .parse(req.body);

    const profile = await verifyAppleIdToken(body.idToken);

    let user = await prisma.user.findFirst({
      where: { authProvider: 'apple', authSubject: profile.subject, deletedAt: null },
    });

    if (!user && profile.email) {
      user = await prisma.user.findFirst({
        where: { email: profile.email, deletedAt: null },
      });
    }

    if (!user) {
      user = await prisma.user.create({
        data: {
          authProvider: 'apple',
          authSubject: profile.subject,
          email: profile.email ?? null,
          firstName: body.firstName ?? null,
          lastName: body.lastName ?? null,
        },
      });
    }

    const [tokens, posCustomerId] = await Promise.all([
      issueAuthTokens(user.id),
      ensurePosCustomerLinked(user.id),
    ]);

    res.json({ ...tokens, user: serializeUser(user), posCustomerId });
  })
);

/**
 * POST /api/v1/auth/google
 */
authRouter.post(
  '/google',
  asyncHandler(async (req, res) => {
    const body = z.object({ idToken: z.string().min(10) }).parse(req.body);
    const profile = await verifyGoogleIdToken(body.idToken);

    let user = await prisma.user.findFirst({
      where: { authProvider: 'google', authSubject: profile.subject, deletedAt: null },
    });

    if (!user && profile.email) {
      user = await prisma.user.findFirst({
        where: { email: profile.email, deletedAt: null },
      });
    }

    if (!user) {
      user = await prisma.user.create({
        data: {
          authProvider: 'google',
          authSubject: profile.subject,
          email: profile.email ?? null,
          firstName: profile.firstName ?? null,
          lastName: profile.lastName ?? null,
        },
      });
    }

    const [tokens, posCustomerId] = await Promise.all([
      issueAuthTokens(user.id),
      ensurePosCustomerLinked(user.id),
    ]);

    res.json({ ...tokens, user: serializeUser(user), posCustomerId });
  })
);

/**
 * POST /api/v1/auth/refresh
 */
authRouter.post(
  '/refresh',
  asyncHandler(async (req, res) => {
    const { refreshToken } = z.object({ refreshToken: z.string().min(10) }).parse(req.body);
    const tokenHash = hashToken(refreshToken);

    const existing = await prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: { select: { id: true, deletedAt: true } } },
    });

    if (
      !existing ||
      existing.revokedAt ||
      existing.expiresAt.getTime() < Date.now() ||
      existing.user.deletedAt
    ) {
      throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token is invalid or expired.');
    }

    await prisma.refreshToken.update({
      where: { id: existing.id },
      data: { revokedAt: new Date() },
    });

    const tokens = await issueAuthTokens(existing.userId);
    res.json(tokens);
  })
);

/**
 * POST /api/v1/auth/logout
 */
authRouter.post(
  '/logout',
  asyncHandler(async (req, res) => {
    const { refreshToken } = z.object({ refreshToken: z.string().min(10) }).parse(req.body);
    await prisma.refreshToken.updateMany({
      where: { tokenHash: hashToken(refreshToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
    res.json({ loggedOut: true });
  })
);
