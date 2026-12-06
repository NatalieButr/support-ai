import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { Controller, Get, type INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { RateLimitModule } from './rate-limit.module';
import { RATE_LIMIT_CLOCK, RATE_LIMIT_WINDOW_MS, SkipRateLimit } from './rate-limit.guard';

@Controller()
class SampleController {
  @Get('limited')
  limited() {
    return 'ok';
  }

  @SkipRateLimit()
  @Get('probe')
  probe() {
    return 'ok';
  }
}

describe('RateLimitGuard', () => {
  let app: INestApplication;
  let now = 0;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [() => ({ RATE_LIMIT_PER_MINUTE: 2 })],
        }),
        RateLimitModule,
      ],
      controllers: [SampleController],
    })
      .overrideProvider(RATE_LIMIT_CLOCK)
      .useValue(() => now)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  // Each test starts in a fresh window
  beforeEach(() => {
    now += RATE_LIMIT_WINDOW_MS;
  });

  afterAll(async () => {
    await app.close();
  });

  it('answers 429 with Retry-After once a client exceeds the limit', async () => {
    const server = app.getHttpServer();
    await request(server).get('/limited').expect(200).expect('X-RateLimit-Remaining', '1');
    await request(server).get('/limited').expect(200).expect('X-RateLimit-Remaining', '0');

    now += 15_000;
    const res = await request(server).get('/limited').expect(429);
    expect(res.headers['retry-after']).toBe('45');
  });

  it('lets the client in again when the window ends', async () => {
    const server = app.getHttpServer();
    for (let i = 0; i < 3; i++) await request(server).get('/limited');

    now += RATE_LIMIT_WINDOW_MS;
    await request(server).get('/limited').expect(200);
  });

  it('does not limit routes marked with @SkipRateLimit()', async () => {
    const server = app.getHttpServer();
    for (let i = 0; i < 5; i++) await request(server).get('/probe').expect(200);
  });
});
