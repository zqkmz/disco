(function () {
  const { metro, patcher, plugin, ui, commands, storage, utils } = vendetta;
  const { React } = metro.common;
  const S = plugin.storage;
  if (typeof S.text !== "string") S.text = "{名前} おはよう！☀️";
  if (typeof S.debug !== "boolean") S.debug = false;

  const ChannelStore = metro.findByStoreName("ChannelStore");
  const UserStore = metro.findByStoreName("UserStore");
  const RelStore = metro.findByStoreName("RelationshipStore");
  const MessageActions = metro.findByProps("sendMessage", "editMessage");
  const LazySheet = metro.findByProps("openLazy", "hideActionSheet");
  const RowMod = metro.findByProps("ActionSheetRow");
  const TableMod = metro.findByProps("TableRow");
  const toast = (m) => { try { ui.toasts.showToast(m, ui.assets.getAssetIDByName("CheckmarkLargeIcon")); } catch (e) {} };

  function nameOf(ch) {
    try {
      const id = (ch.recipients && ch.recipients[0]) || (ch.rawRecipients && ch.rawRecipients[0] && ch.rawRecipients[0].id);
      const u = UserStore.getUser(id);
      const nick = RelStore && RelStore.getNickname ? RelStore.getNickname(id) : null;
      return nick || (u && (u.globalName || u.username)) || "";
    } catch (e) { return ""; }
  }
  function textFor(ch) { return String(S.text || "").split("{名前}").join(nameOf(ch)); }
  function send(ch) {
    const content = textFor(ch);
    if (!content.trim()) return toast("送る文章が空です（プラグインの設定で書いてください）");
    MessageActions.sendMessage(ch.id, { content, tts: false, invalidEmojis: [], validNonShortcutEmojis: [] });
    toast((nameOf(ch) || "相手") + " に送りました");
  }
  function findChannel(props, key) {
    let ch = null;
    const m = /ChannelLongPress-(\d+)/.exec(String(key || ""));
    if (m) ch = ChannelStore.getChannel(m[1]);
    if (ch) return ch.type === 1 ? ch : null;
    if (!props) return null;
    ch = props.channel || (props.channelId && ChannelStore.getChannel(props.channelId));
    if (!ch && props.privateChannel) ch = props.privateChannel;
    if (!ch && props.id && ChannelStore.getChannel(props.id)) ch = ChannelStore.getChannel(props.id);
    return ch && ch.type === 1 ? ch : null; // 1 = 1対1のDM
  }
  function makeRow(ch) {
    const Row = RowMod && RowMod.ActionSheetRow;
    const Icon = TableMod && TableMod.TableRow && TableMod.TableRow.Icon;
    const icon = Icon ? React.createElement(Icon, { source: ui.assets.getAssetIDByName("SunIcon") || ui.assets.getAssetIDByName("SendMessageIcon") }) : undefined;
    const onPress = () => { try { LazySheet.hideActionSheet(); } catch (e) {} send(ch); };
    if (Row) return React.createElement(Row, { key: "mc-send", label: "モーニングコールを送る", icon, onPress });
    return React.createElement(TableMod.TableRow, { key: "mc-send", label: "モーニングコールを送る", icon, onPress });
  }

  let unpatches = [];
  function onLoad() {
    unpatches.push(patcher.before("openLazy", LazySheet, (args) => {
      const comp = args[0], key = args[1], props = args[2];
      if (S.debug) toast("メニュー名: " + key + " / " + Object.keys(props || {}).join(","));
      const ch = findChannel(props, key);
      if (!ch || !comp || typeof comp.then !== "function") return;
      comp.then((mod) => {
        const un = patcher.after("default", mod, (_, res) => {
          React.useEffect(() => () => un(), []);
          try {
            const list = utils.findInReactTree(res, (x) => Array.isArray(x) && x.some((c) => c && c.props && (c.props.label || c.props.onPress)));
            if (list) {
              if (!list.some((c) => c && c.key === "mc-send")) list.unshift(makeRow(ch));
            } else if (res && res.props) {
              const kids = res.props.children;
              res.props.children = [makeRow(ch)].concat(Array.isArray(kids) ? kids : [kids]);
            }
          } catch (e) { if (S.debug) toast("追加できませんでした: " + e.message); }
          return res;
        });
      });
    }));
    try {
      unpatches.push(commands.registerCommand({
        name: "mc",
        displayName: "mc",
        description: "このDMにモーニングコールを送る",
        displayDescription: "このDMにモーニングコールを送る",
        options: [],
        applicationId: "-1",
        inputType: 1,
        type: 1,
        execute: (_args, ctx) => {
          const ch = ctx && ctx.channel;
          if (!ch) return;
          return { content: textFor(ch) };
        },
      }));
    } catch (e) {}
  }
  function onUnload() { unpatches.forEach((u) => { try { u(); } catch (e) {} }); unpatches = []; }

  function Settings() {
    storage.useProxy(S);
    const F = ui.components.Forms;
    const h = React.createElement;
    return h(metro.common.ReactNative.ScrollView, { style: { flex: 1 } },
      h(F.FormSection, { title: "送る文章" },
        h(F.FormInput, { title: "{名前} と書くと、相手の名前に置き換わります", value: S.text, onChange: (v) => (S.text = v), multiline: true, placeholder: "{名前} おはよう！" })),
      h(F.FormSection, { title: "使い方" },
        h(F.FormText, null, "DM一覧で相手を長押し →「モーニングコールを送る」。DMの中では /mc でも送れます。")),
      h(F.FormSection, { title: "うまく出ないとき" },
        h(F.FormSwitchRow, { label: "メニュー名を表示する（調査用）", subLabel: "長押ししたとき、メニューの名前を画面に出します", value: S.debug, onValueChange: (v) => (S.debug = v) })));
  }

  return { onLoad, onUnload, settings: Settings };
})()
