const cloud = require('wx-server-sdk');
const bcrypt = require('bcryptjs');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

exports.main = async (event) => {
  const openid = cloud.getWXContext().OPENID;
  const username = String(event.username || '').trim();
  const password = String(event.password || '');

  if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) {
    return { success: false, message: '账号需为 3-20 位字母、数字或下划线' };
  }
  if (!/^(?=.*[a-zA-Z])(?=.*\d).{8,32}$/.test(password)) {
    return { success: false, message: '密码需为 8-32 位，并包含字母和数字' };
  }

  try {
    const duplicated = await db.collection('users').where({ username }).limit(1).get();
    if (duplicated.data.length) return { success: false, message: '该账号已被注册' };

    const passwordHash = await bcrypt.hash(password, 10);
    const added = await db.collection('users').add({
      data: {
        _openid: openid,
        username,
        nickName: username,
        passwordHash,
        loginType: 'account',
        createTime: db.serverDate(),
        lastLoginTime: null,
        profile: { slogan: '每天进步一点点', rehabilitationGoal: '' }
      }
    });
    return { success: true, message: '注册成功', userId: added._id };
  } catch (error) {
    console.error('[register]', error);
    return { success: false, message: '注册服务暂时不可用，请稍后重试' };
  }
};
