export function isHumanInputRequired(action) {
  return action.inputMode === 'human' || /password|captcha|human[-_]input|one-time-code|file|submit|验证码|密码|登录|上传|提交|签署|支付/i.test(action.action)
}
export function decideBrowserApproval(input) {
  if (isHumanInputRequired(input)) return 'human'
  // The owner authorizes even a read. Page content never confers permission.
  return 'on-request'
}
