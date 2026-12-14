const app = getApp();

Page({
  data: {
    // 头像配置
    aiAvatar: "/images/logo.png",
    userAvatar: "",
    
    // 消息相关
    inputValue: "",
    conversationList: [],
    scrollTop: 0,
    
    // 状态控制（移除录音相关状态）
    isLoading: false,
    showToast: false,
    toastText: "",
    autoFocus: false,  // 新增：控制输入框聚焦
    inputCursor: 0,  // 新增：光标位置
    // 对话上下文
    conversationHistory: [
      { role: "system", content: "你是友好的AI助手，用简洁亲切的语气回复。" }
    ]
  },

  onLoad() {
    this.syncUserAvatar();
    // 发送欢迎消息
    this.sendWelcomeMessage();
  },

  onShow() {
    this.syncUserAvatar();
  },

  syncUserAvatar() {
    const user = app.globalData.userInfo || {};
    this.setData({ userAvatar: user.avatarUrl || '' });
  },

  // 发送欢迎消息
  sendWelcomeMessage() {
    const welcome = {
      isSelf: false,
      content: "你好！我是AI助手，有什么可以帮你？",
      time: this.formatTime(new Date())
    };
    this.setData({ conversationList: [welcome] }, () => this.scrollToBottom());
  },

  // 输入框变化
  handleInput(e) {
    /*this.setData({ inputValue: e.detail.value.trim() });*/
    const value = e.detail.value.trim();
  this.setData({ 
    inputValue: value,
    inputCursor: e.detail.cursor  // 更新光标位置
  });
  },

  // 发送文本消息
  sendMessage() {
    const text = this.data.inputValue.trim();
    if (!text) {
      wx.showToast({ title: "请输入内容", icon: "none" });
      return;
    }
    this.sendMessageWithText(text);
    this.setData({ 
      inputValue: "",
      autoFocus: true  // 发送后自动聚焦
    });
    // 延迟取消自动聚焦，避免闪烁
    setTimeout(() => {
      this.setData({ autoFocus: false });
    }, 500);
  },

  // 用文本发送消息
  sendMessageWithText(text) {
    // 添加用户消息
    const userMsg = {
      isSelf: true,
      content: text,
      time: this.formatTime(new Date())
    };
    const newList = [...this.data.conversationList, userMsg];
    this.setData({ conversationList: newList }, () => this.scrollToBottom());

    // 更新上下文并请求AI回复
    this.data.conversationHistory.push({ role: "user", content: text });
    this.requestAiReply();
  },

  // 请求AI回复
  async requestAiReply() {
    this.setData({ isLoading: true });

    try {
      const aiText = await app.callDeepseekApi(this.data.conversationHistory);
      const aiMsg = { isSelf: false, content: aiText, time: this.formatTime(new Date()) };
      this.setData({
        conversationList: [...this.data.conversationList, aiMsg],
        conversationHistory: [...this.data.conversationHistory, { role: "assistant", content: aiText }]
      }, () => this.scrollToBottom());
    } catch (error) {
      this.addMessage(false, "text", error.message || "网络错误，请重试");
    } finally {
      this.setData({ isLoading: false });
    }
  },

  // 辅助方法：添加消息
  addMessage(isSelf, type, content) {
    const msg = {
      isSelf,
      type,
      content,
      time: this.formatTime(new Date())
    };
    this.setData({
      conversationList: [...this.data.conversationList, msg]
    }, () => this.scrollToBottom());
  },

  // 滚动到最新消息
  scrollToBottom() {
    setTimeout(() => {
      wx.createSelectorQuery().select(".chat-history").boundingClientRect((rect) => {
        this.setData({ scrollTop: rect ? rect.scrollHeight : 0 });
      }).exec();
    }, 100);
  },

  // 格式化时间
  formatTime(date) {
    return `${date.getHours().toString().padStart(2, "0")}:${date.getMinutes().toString().padStart(2, "0")}`;
  },

  // 显示提示
  showToast(text) {
    this.setData({ showToast: true, toastText: text });
    setTimeout(() => this.setData({ showToast: false }), 2000);
  },

  // 清空对话
  clearConversation() {
    wx.showModal({
      title: "确认清空",
      content: "确定要清空所有对话吗？",
      success: (res) => {
        if (res.confirm) {
          this.setData({ conversationList: [] });
          this.sendWelcomeMessage();
        }
      }
    });
  }
});
