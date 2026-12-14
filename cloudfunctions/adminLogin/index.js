const cloud = require('wx-server-sdk');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

exports.main = async (event) => {
  const username = String(event.username || '').trim();
  const password = String(event.password || '');
  if (!username || !password) return { success: false, message: '请输入管理员账号和密码' };
  try {
    const result = await db.collection('admin').where({ username }).limit(1).get();
    const admin = result.data[0];
    if (!admin) return { success: false, message: '用户名或密码错误' };
    const valid = admin.passwordHash ? await bcrypt.compare(password, admin.passwordHash) : admin.password === password;
    if (!valid) return { success: false, message: '用户名或密码错误' };
    if (!admin.passwordHash) {
      await db.collection('admin').doc(admin._id).update({ data: { passwordHash: await bcrypt.hash(password, 10), password: db.command.remove() } });
    }
    const token = crypto.randomBytes(32).toString('hex');
    await db.collection('admin_sessions').add({
      data: {
        token,
        _openid: cloud.getWXContext().OPENID,
        adminId: admin._id,
        expiresAt: Date.now() + 8 * 60 * 60 * 1000,
        createdAt: db.serverDate()
      }
    });
    return { success: true, message: '登录成功', adminInfo: { _id: admin._id, username: admin.username, role: admin.role || 'admin', token } };
  } catch (error) {
    console.error('[adminLogin]', error);
    return { success: false, message: '管理员登录服务暂时不可用' };
  }
};
