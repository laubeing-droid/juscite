/**
 * P13-W11 稳定材料 ID、版本跟踪与分段读取（K0376 / K0441 / K0227），
 * 以及 P12-W16 受管资料树 CRUD 服务（A1089 / K0287 / K0579）。
 */
export {
  createMaterialsStore,
  registerMaterial,
  resolveMaterial,
  readMaterialSegment,
  moveMaterialFile,
} from './materials-lib/mat-store.js'
export { createMaterialsService } from './materials-lib/mat-service.js'
