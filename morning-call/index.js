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

  // メニューの中身は何重にも包まれていることがあるので、行が見つかるまで内側をたどって差し込む
  const MAX_DEPTH = 8;
  function makeInjector(ch) {
    const Row = RowMod && RowMod.ActionSheetRow;
    const Group = Row && Row.Group;
    const cache = new Map();
    const state = { owner: null, seen: [] };
    const isEl = (x) => React.isValidElement(x);
    const nameOfType = (t) => typeof t === "string" ? t : (t && (t.displayName || t.name || (t.type && nameOfType(t.type)) || (t.render && nameOfType(t.render)))) || "?";
    const isRow = (x) => isEl(x) && ((Row && x.type === Row) || (x.props && typeof x.props.label === "string" && typeof x.props.onPress === "function"));
    const kidsOf = (c) => (c === undefined || c === null ? [] : Array.isArray(c) ? c : [c]);

    function insert(node) {
      if (Array.isArray(node)) {
        if (node.some(isRow)) return [makeRow(ch)].concat(node);
        for (let i = 0; i < node.length; i++) {
          const r = insert(node[i]);
          if (r) { const copy = node.slice(); copy[i] = r; return copy; }
        }
        return null;
      }
      if (!isEl(node) || !node.props) return null;
      const kids = kidsOf(node.props.children);
      if ((Group && node.type === Group) || kids.some(isRow))
        return React.cloneElement(node, undefined, makeRow(ch), ...kids);
      for (let i = 0; i < kids.length; i++) {
        const r = insert(kids[i]);
        if (r) { const copy = kids.slice(); copy[i] = r; return React.cloneElement(node, undefined, ...copy); }
      }
      return null;
    }

    function wrapInner(node, path, depth) {
      if (Array.isArray(node)) return node.map((n, i) => wrapInner(n, path + "/" + i, depth));
      if (!isEl(node)) return node;
      const kids = kidsOf(node.props && node.props.children);
      let out = node;
      if (kids.length) {
        const next = kids.map((k, i) => wrapInner(k, path + "/" + i, depth));
        if (next.some((k, i) => k !== kids[i])) out = React.cloneElement(node, undefined, ...next);
      }
      const w = wrapType(node.type, path, depth + 1);
      if (!w) return out;
      const extra = {};
      if (node.key !== null && node.key !== undefined) extra.key = node.key;
      if (node.ref) extra.ref = node.ref;
      return React.createElement(w, Object.assign({}, out.props, extra));
    }

    function wrapType(type, path, depth) {
      if (depth > MAX_DEPTH || !type || typeof type === "string") return null;
      const id = path + "@" + depth;
      const hit = cache.get(id);
      if (hit && hit.type === type) return hit.wrapped;
      let wrapped = null;
      if (typeof type === "function") {
        if (type.prototype && type.prototype.isReactComponent) return null;
        const me = {};
        wrapped = function (props, ref) {
          const res = type.call(this, props, ref);
          try {
            if (state.owner && state.owner !== me) return wrapInner(res, id, depth);
            const done = insert(res);
            if (done) { state.owner = me; return done; }
            if (state.seen.length < 60) state.seen.push(depth + ":" + nameOfType(type));
            return wrapInner(res, id, depth);
          } catch (e) { state.seen.push("ERR " + e.message); return res; }
        };
        Object.keys(type).forEach((k) => { try { wrapped[k] = type[k]; } catch (e) {} });
      } else if (typeof type === "object" && type.type) {
        const inner = wrapType(type.type, path + "m", depth);
        if (inner) wrapped = React.memo(inner, type.compare || undefined);
      } else if (typeof type === "object" && typeof type.render === "function") {
        const inner = wrapType(type.render, path + "f", depth);
        if (inner) wrapped = React.forwardRef((p, r) => inner(p, r));
      }
      if (wrapped) cache.set(id, { type, wrapped });
      return wrapped;
    }
    return { state, wrap: (t) => wrapType(t, "root", 0), nameOfType };
  }

  let unpatches = [];
  function onLoad() {
    unpatches.push(patcher.before("openLazy", LazySheet, (args) => {
      const comp = args[0], key = args[1], props = args[2];
      const ch = findChannel(props, key);
      if (!ch || !comp || typeof comp.then !== "function") {
        if (S.debug) toast("メニュー名: " + key);
        return;
      }
      const inj = makeInjector(ch);
      args[0] = comp.then((mod) => {
        const orig = mod && mod.default ? mod.default : mod;
        const wrapped = inj.wrap(orig);
        if (S.debug) setTimeout(() => {
          if (inj.state.owner) return toast("v3: ボタンを追加しました");
          const info = "v3 " + String(key).replace(/\d+/g, "#") + " type=" + typeof orig + " wrap=" + !!wrapped + " | " + inj.state.seen.join(" > ");
          try { metro.common.clipboard.setString(info); } catch (e) {}
          toast("v3: 追加できませんでした。調査結果をコピーしました");
        }, 1200);
        return wrapped ? { __esModule: true, default: wrapped } : mod;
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
