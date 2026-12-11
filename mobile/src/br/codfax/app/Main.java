package br.codfax.app;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.text.InputType;
import android.view.View;
import android.webkit.JsPromptResult;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Locale;
import org.json.JSONObject;

/** Mostra a CODFAX que roda no computador do dono. Nada da empresa fica guardado no celular além do endereço e da sessão. */
public class Main extends Activity {
  private static final int MIC = 7;
  private WebView web; private String base; private SpeechRecognizer ear; private TextToSpeech voice; private boolean voiceReady; private String pending;
  private SharedPreferences prefs() { return getSharedPreferences("codfax", MODE_PRIVATE); }

  @Override protected void onCreate(Bundle b) {
    super.onCreate(b); base = prefs().getString("base", null);
    voice = new TextToSpeech(this, new TextToSpeech.OnInitListener() { @Override public void onInit(int s) {
      if (s != TextToSpeech.SUCCESS || voice == null) return; int r = voice.setLanguage(new Locale("pt", "BR")); voiceReady = r != TextToSpeech.LANG_MISSING_DATA && r != TextToSpeech.LANG_NOT_SUPPORTED;
      voice.setOnUtteranceProgressListener(new UtteranceProgressListener() {
        @Override public void onStart(String id) { tell("saying", id); } @Override public void onDone(String id) { tell("said", id); } @Override public void onError(String id) { tell("said", id); }
      });
    } });
    if (base == null) askAddress(null); else openOffice();
  }

  // ---------- endereço ----------
  /** Só https: a senha e os dados da empresa nunca passam em rede aberta. */
  static String clean(String raw) {
    String s = raw.trim(); if (s.isEmpty() || s.toLowerCase(Locale.ROOT).startsWith("http://")) return null; if (!s.toLowerCase(Locale.ROOT).startsWith("https://")) s = "https://" + s;
    Uri u = Uri.parse(s); String h = u.getHost(); if (h == null || !h.contains(".") || u.getUserInfo() != null || !h.matches("[A-Za-z0-9.-]+")) return null; return "https://" + h.toLowerCase(Locale.ROOT) + (u.getPort() > 0 && u.getPort() != 443 ? ":" + u.getPort() : "");
  }
  private int dp(int n) { return Math.round(n * getResources().getDisplayMetrics().density); }
  private TextView text(String s, int size, int color) { TextView t = new TextView(this); t.setText(s); t.setTextSize(size); t.setTextColor(color); t.setLineSpacing(0, 1.2f); t.setPadding(0, dp(8), 0, dp(8)); return t; }
  private void askAddress(String problem) {
    dropWeb(); LinearLayout l = new LinearLayout(this); l.setOrientation(LinearLayout.VERTICAL); l.setPadding(dp(24), dp(56), dp(24), dp(32));
    l.addView(text("CODFAX", 30, Color.WHITE)); if (problem != null) l.addView(text(problem, 17, 0xffff9d8c));
    l.addView(text("Este aplicativo mostra a empresa que está rodando no seu computador.\n\n1. Ligue a CODFAX no computador.\n2. Instale o Tailscale no computador e neste celular, com a mesma conta.\n3. No computador, abra Celular no menu da CODFAX e siga os passos.\n4. Digite aqui o endereço que termina em .ts.net.", 17, 0xffd5ddd8));
    final EditText e = new EditText(this); e.setHint("seu-computador.rede.ts.net"); e.setTextColor(Color.WHITE); e.setHintTextColor(0xff8a9691); e.setSingleLine(true); e.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI); if (base != null) e.setText(base.substring(8)); l.addView(e);
    final TextView err = text("", 15, 0xffff9d8c); l.addView(err);
    Button go = new Button(this); go.setText("Conectar"); go.setAllCaps(false); l.addView(go); go.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { String c = clean(e.getText().toString()); if (c == null) { err.setText("Endereço inválido. Copie o que termina em .ts.net."); return; } base = c; prefs().edit().putString("base", c).apply(); openOffice(); } });
    Button ts = new Button(this); ts.setText("Abrir o Tailscale"); ts.setAllCaps(false); l.addView(ts); ts.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { Intent i = getPackageManager().getLaunchIntentForPackage("com.tailscale.ipn"); if (i != null) startActivity(i); else external(Uri.parse("https://play.google.com/store/apps/details?id=com.tailscale.ipn")); } });
    ScrollView s = new ScrollView(this); s.setBackgroundColor(0xff101413); s.addView(l); setContentView(s);
  }
  private void external(Uri u) { try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (ActivityNotFoundException x) { /* sem navegador */ } }
  private boolean ours(String url) { if (url == null || base == null) return false; return url.equals(base) || url.startsWith(base + "/") || url.startsWith(base + "?"); }

  // ---------- escritório ----------
  private void dropWeb() { hush(); if (web != null) { WebView w = web; web = null; w.stopLoading(); w.setWebViewClient(null); w.destroy(); } }
  private void openOffice() {
    dropWeb(); web = new WebView(this); web.setBackgroundColor(0xff101413); WebSettings s = web.getSettings(); s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true); s.setAllowFileAccess(false); s.setAllowContentAccess(false); s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW); s.setMediaPlaybackRequiresUserGesture(false); s.setUserAgentString(s.getUserAgentString() + " CodfaxApp/1");
    web.setWebViewClient(new WebViewClient() {
      // existe a partir do Android 7 (API 24), depois da versão usada para compilar
      public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { String u = r.getUrl().toString(); if (ours(u) || !r.isForMainFrame()) return false; if ("https".equals(r.getUrl().getScheme())) external(r.getUrl()); return true; }
      @Override public void onPageStarted(WebView v, String u, Bitmap f) { if (ours(u)) v.evaluateJavascript(BRIDGE, null); }
      @Override public void onPageFinished(WebView v, String u) { if (ours(u)) v.evaluateJavascript(BRIDGE, null); }
      @Override public void onReceivedError(final WebView v, WebResourceRequest r, WebResourceError e) { if (r.isForMainFrame()) v.post(new Runnable() { @Override public void run() { if (v == web) askAddress("O computador não respondeu. Veja se ele está ligado, com a CODFAX aberta, e se o Tailscale está conectado nos dois."); } }); }
    });
    web.setWebChromeClient(new WebChromeClient() {
      // a página principal pede a voz por aqui; as prévias de sites ficam em sandbox e não conseguem chamar
      @Override public boolean onJsPrompt(WebView v, String url, String m, String d, JsPromptResult r) { if (m == null || !m.startsWith("codfax:")) return false; r.confirm(""); if (ours(url)) ask(m.substring(7)); return true; }
    });
    setContentView(web); web.loadUrl(base + "/");
  }
  private void tell(final String kind, final String value) { runOnUiThread(new Runnable() { @Override public void run() { if (web != null && ours(web.getUrl())) web.evaluateJavascript("window.__codfax&&__codfax(" + JSONObject.quote(kind) + "," + JSONObject.quote(value == null ? "" : value) + ")", null); } }); }
  private void ask(String m) {
    if (m.equals("listen")) { if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) listen(); else requestPermissions(new String[] { Manifest.permission.RECORD_AUDIO }, MIC); }
    else if (m.equals("stop")) { if (ear != null) ear.stopListening(); }
    else if (m.equals("abort")) { closeEar(); }
    else if (m.equals("hush")) { if (voice != null) voice.stop(); }
    else if (m.startsWith("say:")) try {
      JSONObject j = new JSONObject(m.substring(4)); String id = j.getString("id"); if (!voiceReady) { tell("mute", id); return; } voice.setPitch((float) j.optDouble("p", 1)); voice.setSpeechRate((float) j.optDouble("r", 1)); String t = j.getString("t"); int max = TextToSpeech.getMaxSpeechInputLength() - 1;
      if (voice.speak(t.length() > max ? t.substring(0, max) : t, TextToSpeech.QUEUE_FLUSH, null, id) != TextToSpeech.SUCCESS) tell("mute", id);
    } catch (org.json.JSONException x) { /* pedido malformado */ }
  }
  @Override public void onRequestPermissionsResult(int code, String[] p, int[] g) { if (code != MIC) return; if (g.length > 0 && g[0] == PackageManager.PERMISSION_GRANTED) listen(); else { tell("error", "not-allowed"); tell("end", ""); } }
  private void closeEar() { if (ear != null) { ear.destroy(); ear = null; } }
  private void listen() {
    closeEar(); if (!SpeechRecognizer.isRecognitionAvailable(this)) { tell("error", "network"); tell("end", ""); return; }
    ear = SpeechRecognizer.createSpeechRecognizer(this); ear.setRecognitionListener(new RecognitionListener() {
      private void heard(Bundle b) { ArrayList<String> a = b == null ? null : b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION); if (a != null && !a.isEmpty() && !a.get(0).isEmpty()) tell("text", a.get(0)); }
      @Override public void onResults(Bundle b) { heard(b); closeEar(); tell("end", ""); } @Override public void onPartialResults(Bundle b) { heard(b); }
      @Override public void onError(int e) { closeEar(); tell("error", e == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS ? "not-allowed" : e == SpeechRecognizer.ERROR_AUDIO ? "audio-capture" : e == SpeechRecognizer.ERROR_NO_MATCH || e == SpeechRecognizer.ERROR_SPEECH_TIMEOUT ? "no-speech" : "network"); tell("end", ""); }
      @Override public void onReadyForSpeech(Bundle b) { } @Override public void onBeginningOfSpeech() { } @Override public void onRmsChanged(float v) { } @Override public void onBufferReceived(byte[] b) { } @Override public void onEndOfSpeech() { } @Override public void onEvent(int t, Bundle b) { }
    });
    Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH); i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM); i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "pt-BR"); i.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true); i.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, getPackageName()); ear.startListening(i);
  }
  private void hush() { closeEar(); if (voice != null) voice.stop(); }

  @Override public void onBackPressed() { if (web != null && web.canGoBack()) web.goBack(); else moveTaskToBack(true); }
  @Override protected void onPause() { hush(); if (web != null) { tell("end", ""); web.onPause(); } super.onPause(); }
  @Override protected void onResume() { super.onResume(); if (web != null) web.onResume(); }
  @Override protected void onDestroy() { dropWeb(); if (voice != null) { voice.shutdown(); voice = null; } super.onDestroy(); }

  /** Dá à página as mesmas APIs de voz do Chrome, atendidas pelo Android. */
  static final String BRIDGE = "(function(){if(window.__codfax)return;var rec=null,cur=null,n=0,P=window.prompt.bind(window);"
    + "function R(){}R.prototype.start=function(){rec=this;P('codfax:listen')};R.prototype.stop=function(){P('codfax:stop')};R.prototype.abort=function(){if(rec===this)rec=null;P('codfax:abort')};"
    + "function U(t){this.text=t;this.pitch=1;this.rate=1}"
    + "var S={getVoices:function(){return[{lang:'pt-BR',name:'Android'}]},speak:function(u){cur=u;u.__id='f'+(++n);P('codfax:say:'+JSON.stringify({id:u.__id,t:String(u.text),p:u.pitch,r:u.rate}))},cancel:function(){cur=null;P('codfax:hush')}};"
    + "function def(k,v){try{Object.defineProperty(window,k,{value:v,configurable:true,writable:true})}catch(e){}}"
    + "def('SpeechRecognition',R);def('webkitSpeechRecognition',R);def('SpeechSynthesisUtterance',U);def('speechSynthesis',S);"
    + "window.__codfax=function(k,v){var r=rec,u=cur;if(k==='text'&&r&&r.onresult)r.onresult({results:[[{transcript:v}]]});else if(k==='error'&&r&&r.onerror)r.onerror({error:v});else if(k==='end'&&r){rec=null;if(r.onend)r.onend()}"
    + "else if(u&&u.__id===v){if(k==='saying'&&u.onstart)u.onstart();if(k==='said'){cur=null;if(u.onend)u.onend()}if(k==='mute'){cur=null;if(u.onerror)u.onerror({error:'synthesis-unavailable'})}}}})()";
}
