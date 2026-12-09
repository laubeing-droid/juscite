/**
 * 视频纳入扫描的门槛：只有被用户点名的视频才读。
 *
 * 视频读一次是几分钟到几十分钟的本机开销（画面上的字逐段识别 + 音轨转写），
 * 不能像 PDF 那样「进了案件目录就顺手读掉」：把一段庭审录像拷进案卷目录，
 * 打开案件那一刻就开始跑 CPU，用户完全没答应过这件事。
 *
 * 所以视频走「点名制」：只有用户在文件树上点了某个视频的「加入阅读」，
 * 这一次扫描才带上它；开案件扫描、文件监听、写入侧登记、批量重排一律不带。
 * 判定放这里做成纯函数，扫描层只消费结论，测试可以直接钉住边界。
 */
import { isVideoReadableFile } from '../../../shared/knowledgeReadableTypes.shared.js';
/**
 * 从「用户点的是哪个节点」推出本次扫描允许纳入的视频。
 *
 * - 点的是视频 → 只放行这一个（点一个读一个，不会顺带把同目录其它视频也排进去）
 * - 点的是别的文件或文件夹 → 一个都不放行（视频不在这次操作的意图里）
 */
export function resolveEnrolledVideoPaths(targetPath) {
    if (!targetPath)
        return undefined;
    return isVideoReadableFile(targetPath) ? new Set([targetPath]) : undefined;
}
/** 这个视频是否被本次扫描点名 */
export function isVideoEnrolled(relativePath, enrolledVideoPaths) {
    if (!enrolledVideoPaths || enrolledVideoPaths.size === 0)
        return false;
    return enrolledVideoPaths.has(relativePath);
}
