import type { ActivityLogDomain } from '../../../shared/activity-log.ts';
import type { DraftProduct, QuotaResult } from '../../../shared/types';
import { createWxShopRequestClient } from '../core/request';
import type {
  DraftProductFull,
  ListingResult,
  ProductListResult,
  WxShopCategoryPrecheckResult,
  WxShopListingClient,
} from './types';

function normalizeFlag(value: unknown): boolean {
  return value === true || value === 1 || value === '1';
}

function normalizeFailReasons(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map(item => {
      if (typeof item === 'string') return item.trim();
      if (!item || typeof item !== 'object') return '';
      const record = item as Record<string, unknown>;
      return String(record.reason ?? record.message ?? record.desc ?? record.name ?? JSON.stringify(record)).trim();
    })
    .filter(Boolean);
}

function normalizeText(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

export function createWxShopListingClient(accountId: string, domain: ActivityLogDomain = 'productAudit'): WxShopListingClient {
  const wxshop = createWxShopRequestClient({
    accountId,
    domain,
    component: 'WxShopListingClient',
  });

  async function getDraftProducts(pageSize = 30, nextKey = ''): Promise<ProductListResult> {
    const path = '/channels/ec/product/list/get';
    const stage = '获取草稿商品列表';
    const data = await wxshop.request<any>(path, {
      page_size: Math.min(pageSize, 30),
      next_key: nextKey || undefined,
      status: 0,
    }, stage);

    if (data.errcode && data.errcode !== 0) {
      wxshop.throwWxApiError(path, stage, data);
    }

    return {
      productIds: data.product_ids || [],
      nextKey: data.next_key || '',
      hasMore: Boolean(data.next_key),
    };
  }

  async function getProductDetail(productId: string): Promise<DraftProduct> {
    const path = '/channels/ec/product/get';
    const stage = '获取商品详情';
    const data = await wxshop.request<any>(path, {
      product_id: productId,
      data_type: 2,
    }, stage);

    if (data.errcode && data.errcode !== 0) {
      wxshop.throwWxApiError(path, stage, data);
    }

    const product = data.edit_product;
    if (!product) {
      throw new Error(`商品 ${productId} 详情为空`);
    }

    return {
      productId: product.product_id,
      title: product.title,
      headImgs: product.head_imgs || [],
      status: product.status,
      editStatus: product.edit_status,
    };
  }

  /**
   * 把微信 edit_product 里的属性列表聚合成「键:值」文本。
   * attrs 和 sku_attrs 都是 [{ attr_key, attr_value }] 结构，统一处理。
   */
  function aggregateAttrsText(attrs: unknown): string {
    if (!Array.isArray(attrs)) return '';
    return attrs
      .map((item: any) => {
        const key = normalizeText(item?.attr_key ?? item?.key ?? item?.name);
        const value = normalizeText(item?.attr_value ?? item?.value);
        if (!key && !value) return '';
        return key ? `${key}:${value}` : value;
      })
      .filter(Boolean)
      .join(' ');
  }

  /**
   * 把 skus[].sku_attrs 聚合成一段文本，供合规扫描抽 SKU 属性。
   */
  function aggregateSkuAttrsText(skus: unknown): string {
    if (!Array.isArray(skus)) return '';
    const parts: string[] = [];
    for (const sku of skus) {
      const text = aggregateAttrsText(sku?.sku_attrs);
      if (text) parts.push(text);
    }
    return Array.from(new Set(parts)).join(' ');
  }

  async function getProductDetailFull(productId: string): Promise<DraftProductFull> {
    const path = '/channels/ec/product/get';
    const stage = '获取商品详情（含可扫描字段）';
    const data = await wxshop.request<any>(path, {
      product_id: productId,
      data_type: 2,
    }, stage);

    if (data.errcode && data.errcode !== 0) {
      wxshop.throwWxApiError(path, stage, data);
    }

    const product = data.edit_product;
    if (!product) {
      throw new Error(`商品 ${productId} 详情为空`);
    }

    return {
      productId: product.product_id,
      title: product.title,
      headImgs: product.head_imgs || [],
      status: product.status,
      editStatus: product.edit_status,
      desc: normalizeText(product.desc_info?.desc) || undefined,
      attrsText: aggregateAttrsText(product.attrs) || undefined,
      skuAttrsText: aggregateSkuAttrsText(product.skus) || undefined,
    };
  }

  async function getProductQrcode(productId: string) {
    const path = '/channels/ec/product/qrcode/get';
    const stage = '获取商品二维码';
    // 官方接口要求在服务端调用，并且只支持上架销售中的小店自营商品。
    // 这里保持最小请求体，避免把企业微信归因参数误带到普通商家查看场景里。
    const data = await wxshop.request<any>(path, {
      product_id: productId,
      qrcode_type: 1,
    }, stage);

    if (data.errcode && data.errcode !== 0) {
      wxshop.throwWxApiError(path, stage, data);
    }

    const qrcodeUrl = typeof data.product_qrcode === 'string' ? data.product_qrcode.trim() : '';
    if (!qrcodeUrl) {
      throw new Error(`商品 ${productId} 二维码链接为空`);
    }

    return {
      productId,
      qrcodeUrl,
    };
  }

  async function precheckProductCategory(catId: string): Promise<WxShopCategoryPrecheckResult> {
    const path = '/channels/ec/product/categoryprecheck';
    const stage = '发品前类目校验';
    const normalizedCatId = catId.trim();
    if (!/^\d+$/u.test(normalizedCatId)) throw new Error('发品前类目校验缺少有效叶子类目 ID');
    wxshop.logger.info('按微信小店官方文档执行发品前类目校验', {
      method: 'POST',
      path,
      body: { cat_id: Number(normalizedCatId) },
    });
    const data = await wxshop.request<any>(path, { cat_id: Number(normalizedCatId) }, stage);

    if (data.errcode && data.errcode !== 0) {
      wxshop.throwWxApiError(path, stage, data);
    }

    return {
      catId: normalizedCatId,
      allPass: Boolean(data.all_pass),
      failReasons: normalizeFailReasons(data.fail_reasons),
    };
  }

  async function submitProductAudit(productId: string): Promise<ListingResult> {
    return wxshop.request<ListingResult>('/channels/ec/product/listing', { product_id: productId }, '提交商品提审');
  }

  async function getAuditQuota(): Promise<QuotaResult> {
    const path = '/channels/ec/product/getauditquota';
    const stage = '获取商品提审配额';
    const data = await wxshop.request<any>(path, {}, stage);

    if (data.errcode && data.errcode !== 0) {
      wxshop.throwWxApiError(path, stage, data);
    }

    if (!data.audit_quota) {
      return { quota: 0, total: 0 };
    }

    return {
      quota: data.audit_quota.avail_quota,
      total: data.audit_quota.total_quota,
    };
  }

  async function deleteProduct(productId: string): Promise<ListingResult> {
    return wxshop.request<ListingResult>('/channels/ec/product/delete', { product_id: productId }, '删除商品草稿');
  }

  return {
    getDraftProducts,
    getProductDetail,
    getProductDetailFull,
    getProductQrcode,
    precheckProductCategory,
    submitProductAudit,
    getAuditQuota,
    deleteProduct,
  };
}
