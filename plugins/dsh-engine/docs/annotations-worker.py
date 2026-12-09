"""标注区域图像 worker：按页渲染一份 PDF 并按选区裁出 PNG（JSON stdin/stdout）。

来源：OpenContracts（MIT）：20261206_克隆 opencontractserver/utils/pdf_token_extraction.py
（_render_pdf_page / _crop_region_from_rendered_page / crop_image_from_pdf 的页-region
缩放与边界钳制规则照搬）。P01-W13 适配：渲染由 pdf2image/poppler 换成随包
pypdfium2+PIL；剥去 Django/PAWLS/storage 层与原 catch-all 吞错，坐标/页超界具名
region_out_of_range、渲染失败具名 render_failed；只渲染请求页，不渲染整册。

请求 JSON：{source, page(1起), bbox:[left,top,right,bottom] 可选(pt，bbox_dpi 给定时为
该 dpi 渲染图像素), dpi 可选(默认150)}。成功返回 {ok,image_base64,width,height,page,
region,source:{page_count,page_width,page_height,rotation,dpi}}；失败 {ok,code,message}。
"""
import base64
import io
import json
import sys

DEFAULT_DPI = 150  # OpenContracts pdf_token_extraction.DEFAULT_IMAGE_EXTRACTION_DPI 同值


def fail(code, message):
    return {'ok': False, 'code': code, 'message': message}


def crop_region(rendered, box, page_width, page_height):
    """OpenContracts _crop_region_from_rendered_page 原规则：pt→px 缩放后钳制边缘裁剪。"""
    px0 = max(0, min(int(box[0] * rendered.width / page_width), rendered.width - 1))
    py0 = max(0, min(int(box[1] * rendered.height / page_height), rendered.height - 1))
    px1 = max(px0 + 1, min(int(box[2] * rendered.width / page_width), rendered.width))
    py1 = max(py0 + 1, min(int(box[3] * rendered.height / page_height), rendered.height))
    return px0, py0, px1, py1


def main():
    request = json.load(sys.stdin)
    import pypdfium2 as pdfium

    page = request.get('page')
    if isinstance(page, bool) or not isinstance(page, int) or page < 1:
        return fail('region_out_of_range', '页码无效：page 必须是 1 起的整数')
    try:
        doc = pdfium.PdfDocument(request['source'])
    except Exception as error:
        return fail('render_failed', 'PDF 打不开或已损坏：%s' % error)
    try:
        if page > len(doc):
            return fail('region_out_of_range', '页 %d 超出册页数 %d' % (page, len(doc)))
        pdf_page = doc[page - 1]
        dpi = request.get('dpi') or DEFAULT_DPI
        rendered = pdf_page.render(scale=dpi / 72).to_pil()  # pypdfium2 按 /Rotate 与 CropBox 出视图
        cropped = rendered
        try:
            page_width, page_height = pdf_page.get_size()  # 旋转后的视图尺寸(pt)
            bbox = request.get('bbox')
            if bbox is not None:
                if not isinstance(bbox, list) or len(bbox) != 4:
                    return fail('region_out_of_range', '选区坐标无效：bbox 需为 [left, top, right, bottom]')
                try:
                    box = [float(value) for value in bbox]
                except (TypeError, ValueError):
                    return fail('region_out_of_range', '选区坐标无效：bbox 四项均须为数字')
                bbox_dpi = request.get('bbox_dpi')
                if bbox_dpi:
                    box = [value * 72.0 / bbox_dpi for value in box]
                if box[0] > box[2]:
                    box[0], box[2] = box[2], box[0]
                if box[1] > box[3]:
                    box[1], box[3] = box[3], box[1]
                if box[2] <= 0 or box[3] <= 0 or box[0] >= page_width or box[1] >= page_height:
                    return fail('region_out_of_range', '选区 %s 完全在页 %d 视图 %sx%s 之外' % (box, page, page_width, page_height))
                region = crop_region(rendered, box, page_width, page_height)
                cropped = rendered.crop(region)
            else:
                region = (0, 0, rendered.width, rendered.height)
            buffer = io.BytesIO()
            cropped.save(buffer, format='PNG')
            return {'ok': True, 'format': 'png',
                    'image_base64': base64.b64encode(buffer.getvalue()).decode('ascii'),
                    'width': cropped.width, 'height': cropped.height, 'page': page,
                    'region': list(region),
                    'source': {'page_count': len(doc), 'page_width': page_width,
                               'page_height': page_height, 'rotation': pdf_page.get_rotation(),
                               'dpi': dpi}}
        finally:
            if cropped is not rendered:
                cropped.close()
            rendered.close()
    except Exception as error:
        return fail('render_failed', '页 %d 渲染失败：%s' % (page, error))


try:
    response = main()
except Exception as error:  # stdin 非法等工人体外错误也具名，不假成功
    response = fail('render_failed', '区域图 worker 未完成：%s' % error)
print(json.dumps(response, ensure_ascii=False))
