# 受选区限制的 PDF 副本处理

- [Yahuicai/pdf-watermark-artifact-remover](https://github.com/Yahuicai/pdf-watermark-artifact-remover/tree/3e55fa66dd4cfb66c5058ab603eefb997cb8d436) src/pdf_watermark_artifact_remover/core.py → marked.py。只认 /Artifact 的 /Watermark 属性，解引用命名属性，核对嵌套配平。按页和绘制指令选择，绝不批改共享资源。
- [PeterPanSwift/pdf-image-watermark-remover](https://github.com/PeterPanSwift/pdf-image-watermark-remover/tree/c24ea9b06d62aa959377b64ab0ab50b5ffb1dd10) remove_watermark.py → color_mask.py。保留墨迹和连通域方法。只在指定区域对原始颜色求掩膜，不校正纸色、去色、全页归一化或扁平化。
- [Purestone/purescan](https://github.com/Purestone/purescan/tree/d1e020828133e266238d976dfcb419dbd6778942) purescan/core.py → multiply.py。只接受经确认的同尺寸 PNG 模板，保守限制逆运算区域。

三项均为 MIT，声明见 LICENSE.txt。离线装配由 packaging/scripts/stage-watermark.py 负责，轮子保留原授权和第三方声明。派生副本不作安全删除或真伪判断。
