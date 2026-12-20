import type { NextFunction, Request, Response } from 'express';
import { verifyCustomerAccessToken } from '../../core/auth/jwt';
import { prisma } from '../../db/prisma';
import { AppError, asyncHandler } from '../../lib/errors';

export interface AuthenticatedCustomerRequest extends Request {
  customer?: {
    userId: string;
  };
}

export const requireCustomerAuth = asyncHandler(
  async (req: AuthenticatedCustomerRequest, _res: Response, next: NextFunction) => {
    const authHeader = req.header('authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new AppError(401, 'UNAUTHORIZED', 'Missing or invalid Authorization Bearer token.');
    }

    const token = authHeader.slice('Bearer '.length).trim();
    let payload;
    try {
      payload = await verifyCustomerAccessToken(token);
    } catch {
      throw new AppError(401, 'INVALID_TOKEN', 'Access token is invalid or expired.');
    }

    const user = await prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, deletedAt: true },
    });

    if (!user || user.deletedAt) {
      throw new AppError(401, 'ACCOUNT_NOT_FOUND', 'Customer account is no longer active.');
    }

    req.customer = { userId: user.id };
    next();
  }
);
