/**
 * 货运雷达 · 高德开放平台客户端（P4）
 *
 * 封装高德 Web 服务 API，提供：
 *  - 地理编码：城市名 → 经纬度（geocode/geo）
 *  - 驾车路径规划：起终点 → 距离/时长/过路费（direction/driving）
 *  - 天气查询：城市 → 实时天气（weather/weatherInfo）
 *  - 周边检索：加油站/餐馆等 POI（place/around）
 *
 * 无 API Key（AMAP_KEY）时全部回退到 Mock（见 data/seed.ts 的城市距离），
 * 保证演示与测试不依赖外部服务；配置 key 后自动使用真实数据。
 */

import { distBetween } from '../data/seed.js';

/** 路线策略（对应高德 strategy，0=速度优先默认，1=费用优先不走高速…） */
export type AmapStrategy = 0 | 1 | 4 | 10 | 11;

/** 驾车路径规划结果 */
export interface DrivingPlan {
  distanceKm: number;
  /** 预计行驶时长（分钟） */
  durationMin: number;
  /** 过路费（元，高德估算） */
  toll: number;
  /** 是否来自真实高德（false = mock 估算） */
  real: boolean;
  /** 路径步骤摘要（真实数据才有） */
  steps?: string[];
}

/** 天气信息 */
export interface AmapWeather {
  /** 城市 */
  city: string;
  /** 天气现象，如"晴" */
  weather: string;
  /** 温度（℃） */
  temp: number;
  /** 风力等级，如"3" */
  windScale: string;
  /** 相对湿度 % */
  humidity: number;
  /** 是否真实数据 */
  real: boolean;
}

/** 周边 POI */
export interface AmapPoi {
  name: string;
  address: string;
  type: string;
  /** 距离（米） */
  distance: number;
}

const BASE = 'https://restapi.amap.com/v3';

export interface AmapClientOptions {
  apiKey?: string;
  timeoutMs?: number;
}

export class AmapClient {
  private key: string | undefined;
  private timeoutMs: number;
  /** 请求失败时自动降级返回 Mock（P13：key 无效/超时也不打断功能） */
  private fallbackOnError: boolean;

  constructor(opts: AmapClientOptions = {}) {
    this.key = opts.apiKey;
    this.timeoutMs = opts.timeoutMs ?? 8000;
    this.fallbackOnError = true;
  }

  get enabled(): boolean {
    return !!this.key;
  }

  /** 关闭自动降级（严格模式，测试用） */
  set strict(v: boolean) {
    this.fallbackOnError = !v;
  }

  /** 最近一次错误的提示（用于 UI 说明数据来源） */
  lastError = '';

  private async get<T>(path: string, params: Record<string, string>): Promise<T> {
    const url = new URL(`${BASE}${path}`);
    url.searchParams.set('key', this.key!);
    url.searchParams.set('output', 'JSON');
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let res: Response;
    try {
      res = await fetch(url.toString(), { signal: controller.signal });
    } catch (e) {
      clearTimeout(timer);
      throw new Error(`高德请求失败：${(e as Error).message}`);
    }
    clearTimeout(timer);
    const body = (await res.json()) as { status: string; info: string; [k: string]: unknown };
    if (body.status !== '1') {
      throw new Error(`高德返回错误：${body.info ?? '未知'}`);
    }
    return body as T;
  }

  /** 城市名 → 经纬度（lng,lat）+ adcode（天气接口用） */
  async geocode(city: string): Promise<{ lng: number; lat: number; adcode?: string }> {
    const body = await this.get<{ geocodes: Array<{ location?: string; adcode?: string }> }>('/geocode/geo', { address: city });
    const loc = body.geocodes?.[0];
    if (!loc?.location) throw new Error(`无法解析城市坐标：${city}`);
    const [lngRaw, latRaw] = loc.location.split(',');
    const lng = Number(lngRaw);
    const lat = Number(latRaw);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) throw new Error(`坐标格式异常：${city}`);
    return { lng, lat, adcode: loc.adcode };
  }

  /**
   * 驾车路径规划
   * @param strategy 0=速度优先 1=费用优先(不走高速) 4=躲避拥堵 10=速度优先不走高速 11=费用优先不走高速
   */
  async driving(fromCity: string, toCity: string, strategy: AmapStrategy = 0): Promise<DrivingPlan> {
    if (!this.enabled) return this.mockDriving(fromCity, toCity, strategy);
    try {
      const [o, d] = await Promise.all([this.geocode(fromCity), this.geocode(toCity)]);
      const body = await this.get<{ route: { paths: Array<{ distance: string; duration: string; tolls: string; steps: Array<{ instruction: string }> }> } }>(
        '/direction/driving',
        {
          origin: `${o.lng},${o.lat}`,
          destination: `${d.lng},${d.lat}`,
          strategy: String(strategy),
        },
      );
      const path = body.route?.paths?.[0];
      if (!path) throw new Error('高德未返回路径');
      return {
        distanceKm: Math.round(Number(path.distance) / 1000),
        durationMin: Math.round(Number(path.duration) / 60),
        toll: Number(path.tolls) || 0,
        real: true,
        steps: path.steps.slice(0, 8).map(s => s.instruction),
      };
    } catch (e) {
      // P13：key 无效/网络失败自动降级 Mock，不打断功能
      this.lastError = (e as Error).message;
      if (this.fallbackOnError) return this.mockDriving(fromCity, toCity, strategy);
      throw e;
    }
  }

  /** Mock 路径（key 未配置或失败时） */
  private mockDriving(fromCity: string, toCity: string, strategy: AmapStrategy): DrivingPlan {
    const km = distBetween(fromCity, toCity);
    const toll = strategy === 1 || strategy === 11 ? 0 : km * 1.2;
    return { distanceKm: km, durationMin: Math.round((km / 60) * 60), toll, real: false };
  }

  /** 实时天气 */
  async weather(city: string): Promise<AmapWeather> {
    if (!this.enabled) return this.mockWeather(city);
    try {
      const geo = await this.geocode(city);
      // 天气接口需 adcode（行政区编码），经纬度不支持
      const cityParam = geo.adcode || `${geo.lng.toFixed(2)},${geo.lat.toFixed(2)}`;
      const body = await this.get<{ lives: Array<{ city: string; weather: string; temperature: string; windpower: string; humidity: string }> }>(
        '/weather/weatherInfo',
        { city: cityParam, extensions: 'base' },
      );
      const live = body.lives?.[0];
      if (!live) throw new Error('高德未返回天气');
      return {
        city: live.city || city,
        weather: live.weather,
        temp: Number(live.temperature),
        windScale: live.windpower,
        humidity: Number(live.humidity),
        real: true,
      };
    } catch (e) {
      this.lastError = (e as Error).message;
      if (this.fallbackOnError) return this.mockWeather(city);
      throw e;
    }
  }

  /** Mock 天气 */
  private mockWeather(city: string): AmapWeather {
    return { city, weather: '晴', temp: 20, windScale: '2', humidity: 50, real: false };
  }

  /** 周边 POI：加油站/餐馆等 */
  async poisAround(city: string, keyword: string, radius = 5000): Promise<AmapPoi[]> {
    if (!this.enabled) return this.mockPois(city);
    try {
      const geo = await this.geocode(city);
      const body = await this.get<{ pois: Array<{ name: string; address: string; type: string; distance: string }> }>(
        '/place/around',
        { location: `${geo.lng},${geo.lat}`, keywords: keyword, radius: String(radius), types: '010000|020000' },
      );
      return (body.pois ?? []).slice(0, 10).map(p => ({
        name: p.name,
        address: p.address ?? '',
        type: p.type ?? keyword,
        distance: Number(p.distance) || 0,
      }));
    } catch (e) {
      this.lastError = (e as Error).message;
      if (this.fallbackOnError) return this.mockPois(city);
      throw e;
    }
  }

  /** Mock POI */
  private mockPois(city: string): AmapPoi[] {
    return [
      { name: `${city}中石化加油站`, address: `${city}主干道附近`, type: '加油站', distance: 1200 },
      { name: `${city}服务区餐厅`, address: `${city}高速服务区`, type: '餐饮', distance: 800 },
      { name: `${city}货运停车场`, address: `${city}物流园旁`, type: '停车场', distance: 2000 },
    ].map(p => ({ ...p, distance: p.distance + (city.length * 37) % 400 }));
  }
}
