// 兼容旧版本调用。新的语音合成功能统一由 speechSynthesis 云函数处理，
// 不再向客户端下发任何第三方访问令牌。
exports.main = async () => ({
  success: false,
  deprecated: true,
  message: '请部署并调用 speechSynthesis 云函数'
});
