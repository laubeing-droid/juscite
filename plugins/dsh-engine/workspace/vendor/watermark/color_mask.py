import cv2
import numpy as np


def ink_mask(
    bgr: np.ndarray,
    ink_max: int = 120,
    protect: int = 3,
    edge_max: int = 220,
) -> np.ndarray:
    """回傳「文字筆劃 + 其周圍該保護的邊緣」的遮罩，這些像素一律不動。

    筆劃邊緣是抗鋸齒的半色調，彩度與亮度剛好落在浮水印的判定範圍內；不保護的話
    字會被啃掉一圈，看起來像斷筆。

    但安全邊只涵蓋「暗到 edge_max 以下」的邊緣像素。整圈無條件保護會出事：文字
    密集的段落裡，每個字的保護環會連成一片，把夾在字行之間的浮水印完全罩住，實測
    殘留有 98.7% 就卡在這裡。亮度已達 edge_max 的像素九成以上是紙、不是筆劃，交給
    顏色判斷處理才對——它本來就只會挑出帶色的那些。
    """
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    core = (gray <= ink_max).astype(np.uint8)
    if protect <= 0:
        return core.astype(bool)
    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * protect + 1, 2 * protect + 1))
    ring = cv2.dilate(core, k).astype(bool) & (gray < edge_max)
    return core.astype(bool) | ring


def connected_to(mask: np.ndarray, seeds: np.ndarray) -> np.ndarray:
    """形態學重建：保留 mask 中含有 seeds 像素的連通區塊，整塊取回。"""
    if not seeds.any():
        return np.zeros_like(mask, dtype=bool)
    count, labels = cv2.connectedComponents(mask.astype(np.uint8), connectivity=8)
    keep = np.unique(labels[seeds])
    keep = keep[keep != 0]
    lut = np.zeros(count, dtype=bool)
    lut[keep] = True
    return lut[labels]


def keep_large_blobs(mask: np.ndarray, min_blob: int = 6) -> np.ndarray:
    """只保留「裝得下一個半徑 min_blob 圓盤」的連通區塊。

    浮水印是大片色塊；彩色文字（紅色標題）的抗鋸齒邊緣則是幾像素寬的細絲，
    彩度與亮度剛好也落在判定範圍內。用 opening 找出粗胖的核心，再取回與核心
    相連的整個區塊，就能保住浮水印的細部、同時丟掉這些細絲。
    """
    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * min_blob + 1, 2 * min_blob + 1))
    core = cv2.morphologyEx(mask.astype(np.uint8), cv2.MORPH_OPEN, k)
    return connected_to(mask, core > 0)


def watermark_mask(
    bgr: np.ndarray,
    sat_min: int = 22,
    sat_max: int = 160,
    val_min: int = 140,
    ink_max: int = 120,
    protect: int = 3,
    min_blob: int = 6,
    sat_far: int = 12,
    min_gap: int = 8,
    sat_weak: int = 8,
    grow: int = 25,
) -> np.ndarray:
    """回傳浮水印像素的布林遮罩（空間自適應門檻 + 遲滯擴張）。

    彩色像素有兩種來源，必須分開：浮水印，以及彩色文字（紅色標題）筆劃邊緣
    的抗鋸齒色邊。兩者的關鍵差別是「離墨跡多遠」——色邊必定緊貼筆劃，浮水印
    則大片落在空白處。因此門檻分區域給：
      - 離墨跡超過 min_gap 的空白處：彩度只要 ≥ sat_far 就算浮水印。那裡沒有
        內容可傷，抓寬一點只會順便洗掉掃描雜訊。
      - 貼著文字的地方：要 ≥ sat_min，而且該色塊必須夠大（min_blob）才算數，
        免得把紅字的色邊當成浮水印吃掉。
    確定區決定之後，再往外把「相連、彩度只有 sat_weak、且在 grow 像素內」的
    邊緣漸弱像素一併納入；浮水印邊緣彩度是漸弱的，少了這步輪廓會留一圈殘影。

    sat_max  高於此彩度視為「真正的彩色內容」（紅色標題、印章、照片），保留。
    val_min  低於此亮度視為文字筆劃，保留（浮水印壓在字上時字仍是深色）。
    ink_max  低於此灰階值視為墨跡，連同周圍 protect 像素一起保護。
    """
    hsv = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV)
    s = hsv[:, :, 1]
    v = hsv[:, :, 2]
    ink = ink_mask(bgr, ink_max=ink_max, protect=protect)

    def band(lo: int) -> np.ndarray:
        m = ((s >= lo) & (s <= sat_max) & (v >= val_min)).astype(np.uint8)
        # 補掉內部的小洞讓整塊連成一片，再把 closing 順手填進來的深色像素扣掉。
        # 兩者的順序不可顛倒，而且事後一定要重新檢查亮度：細的深色結構（表格
        # 線、細筆劃）只有一兩個像素寬，被兩側的浮水印一夾就會被 closing 併吞，
        # 結果整條線在浮水印交叉處被打斷成虛線。
        m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))
        return m.astype(bool) & (v >= val_min) & ~ink

    # 到最近墨跡的距離；細又淡的浮水印線條就是靠這個和文字色邊區分開來
    far = cv2.distanceTransform((~ink).astype(np.uint8), cv2.DIST_L2, 3) > min_gap
    # 空白處的門檻放得低，掃描雜訊也會零星超標；用 opening 濾掉這些孤立點，
    # 真正的浮水印線條有寬度，不會被濾掉
    faint = cv2.morphologyEx(
        (band(sat_far) & far).astype(np.uint8),
        cv2.MORPH_OPEN,
        cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3)),
    ).astype(bool)
    seeds = keep_large_blobs(band(sat_min), min_blob=min_blob) | faint
    if not seeds.any():
        return seeds
    if sat_weak >= min(sat_min, sat_far):
        return seeds

    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * grow + 1, 2 * grow + 1))
    limit = cv2.dilate(seeds.astype(np.uint8), k).astype(bool)
    return connected_to(band(sat_weak) & limit, seeds)
