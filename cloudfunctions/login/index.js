const cloud = require('wx-server-sdk');
const bcrypt = require('bcryptjs');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const users = db.collection('users');

function sanitize(user) {
  const safe = Object.assign({}, user);
  delete safe.password;
  delete safe.passwordHash;
  return safe;
}

exports.main = async (event) => {
  const context = cloud.getWXContext();
  const openid = context.OPENID;

  try {
    if (event.loginType === 'session') {
      const result = await users.where({ _openid: openid }).limit(1).get();
      if (!result.data.length) return { success: false, message: '登录已过期' };
      return { success: true, userInfo: sanitize(result.data[0]), openid };
    }

    if (event.loginType === 'wechat') {
      const result = await users.where({ _openid: openid }).limit(1).get();
      let user = result.data[0];
      if (!user) {
        const now = db.serverDate();
        const added = await users.add({
          data: {
            _openid: openid,
            username: `wx_${openid.slice(-8)}`,
            nickName: '微信用户',
            loginType: 'wechat',
            createTime: now,
            lastLoginTime: now,
            profile: { slogan: '每天进步一点点', rehabilitationGoal: '' }
          }
        });
        user = (await users.doc(added._id).get()).data;
      } else {
        await users.doc(user._id).update({ data: { lastLoginTime: db.serverDate() } });
      }
      return { success: true, userInfo: sanitize(user), openid };
    }

    if (event.loginType !== 'account') {
      return { success: false, message: '不支持的登录方式' };
    }

    const username = String(event.username || '').trim();
    const password = String(event.password || '');
    if (!username || !password) return { success: false, message: '请输入账号和密码' };

    const result = await users.where({ username }).limit(1).get();
    if (!result.data.length) return { success: false, message: '账号或密码错误' };

    const user = result.data[0];
    const valid = user.passwordHash
      ? await bcrypt.compare(password, user.passwordHash)
      : user.password === password;
    if (!valid) return { success: false, message: '账号或密码错误' };

    const updates = { lastLoginTime: db.serverDate(), _openid: openid, loginType: 'account' };
    if (!user.passwordHash) {
      updates.passwordHash = await bcrypt.hash(password, 10);
      updates.password = db.command.remove();
    }
    await users.doc(user._id).update({ data: updates });
    user._openid = openid;
    user.loginType = 'account';
    return { success: true, userInfo: sanitize(user), openid };
  } catch (error) {
    console.error('[login]', error);
    return { success: false, message: '登录服务暂时不可用，请稍后重试' };
  }
};
