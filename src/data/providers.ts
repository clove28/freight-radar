/**
 * 货运雷达 · 外部服务 Provider 抽象（P11）
 *
 * 演示环境用本地实现（返回验证码/规则区间），生产环境可一键切换到真实服务商。
 * 每个 Provider 都是接口 + 本地实现 + 真实实现骨架，接入只需：
 *   1. 配置环境变量（密钥等）
 *   2. 在 app.ts/index.ts 里用真实实现替换本地实现
 */

// ---------- 短信服务商 ----------

/** 短信发送结果 */
export interface SmsSendResult {
  ok: boolean;
  /** 演示环境返回验证码；生产环境应为空 */
  devCode?: string;
  error?: string;
}

export interface SmsProvider {
  /** 发送验证码短信（返回是否成功；演示环境附带 devCode） */
  send(phone: string, code: string): Promise<SmsSendResult>;
}

/** 本地演示实现：验证码直接返回（开发/演示用） */
export class DevSmsProvider implements SmsProvider {
  async send(_phone: string, code: string): Promise<SmsSendResult> {
    return { ok: true, devCode: code, error: undefined };
  }
}

/**
 * 阿里云短信实现骨架（生产用）。
 * 需要环境变量：ALIYUN_SMS_ACCESS_KEY / ALIYUN_SMS_SECRET / ALIYUN_SMS_SIGN / ALIYUN_SMS_TEMPLATE
 * 接入说明：使用 @alicloud/dysmsapi20170525 SDK 发送，
 * 本骨架保留接口签名，接入后替换 send 内部实现即可。
 */
export class AliyunSmsProvider implements SmsProvider {
  constructor(private opts: { accessKey: string; secret: string; sign: string; template: string }) {}

  async send(phone: string, code: string): Promise<SmsSendResult> {
    // 真实实现（接入 @alicloud/dysmsapi20170525）：
    //   const client = new DysmsapiClient({ accessKeyId: this.opts.accessKey, accessKeySecret: this.opts.secret });
    //   await client.sendSms({ phoneNumbers: phone, signName: this.opts.sign, templateCode: this.opts.template,
    //     templateParam: JSON.stringify({ code }) });
    void phone;
    void code;
    return { ok: false, error: '阿里云短信：请在 SmsProvider 接入 SDK 后启用（见 providers.ts 注释）' };
  }
}

/** 按环境变量选择短信实现 */
export function createSmsProvider(env: Record<string, string | undefined> = process.env): SmsProvider {
  if (env.SMS_PROVIDER === 'aliyun' && env.ALIYUN_SMS_ACCESS_KEY) {
    return new AliyunSmsProvider({
      accessKey: env.ALIYUN_SMS_ACCESS_KEY,
      secret: env.ALIYUN_SMS_SECRET ?? '',
      sign: env.ALIYUN_SMS_SIGN ?? '',
      template: env.ALIYUN_SMS_TEMPLATE ?? '',
    });
  }
  return new DevSmsProvider();
}

// ---------- 行情指数 ----------

/**
 * 真实行情 API 实现骨架（P11）。
 * 数据源可接：满帮/运满满开放平台、货运价格指数服务商、自建统计。
 * 接口与 core/quote.ts 的 QuoteProvider 一致，接入后替换 RuleQuoteProvider 即可。
 */
import type { CargoClass } from '../core/types.js';
import type { QuoteProvider, QuoteRange } from '../core/quote.js';
import { quoteFor } from '../core/quote.js';

export class ApiQuoteProvider implements QuoteProvider {
  constructor(private url: string, private apiKey?: string) {}

  async getRange(cls: CargoClass, km: number): Promise<QuoteRange> {
    // 真实实现：
    //   const res = await fetch(`${this.url}?cls=${cls}&km=${km}`, { headers: { Authorization: `Bearer ${this.apiKey}` } });
    //   const data = await res.json();
    //   return { low: data.low, high: data.high, note: data.note };
    void this.url;
    void this.apiKey;
    // 未接入真实数据源前，退化为规则估算（保持演示可用）
    return quoteFor(cls, km);
  }
}

/** 按环境变量选择行情实现 */
export function createQuoteProvider(env: Record<string, string | undefined> = process.env): QuoteProvider {
  if (env.QUOTE_API_URL) {
    return new ApiQuoteProvider(env.QUOTE_API_URL, env.QUOTE_API_KEY);
  }
  return { getRange: async (cls, km) => quoteFor(cls, km) };
}
