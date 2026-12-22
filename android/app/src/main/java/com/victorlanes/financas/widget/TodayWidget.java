package com.victorlanes.financas.widget;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.widget.RemoteViews;

import com.victorlanes.financas.R;

/** Widget "Quanto posso gastar hoje". */
public class TodayWidget extends AppWidgetProvider {
    @Override
    public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
        updateWidgets(c, m, ids);
    }

    static void updateWidgets(Context c, AppWidgetManager m, int[] ids) {
        WidgetStore.Data d = WidgetStore.load(c);
        for (int id : ids) {
            RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_today);
            if (!d.ok) {
                v.setTextViewText(R.id.today_value, "Abra o app");
                v.setTextViewText(R.id.today_sub, "");
            } else if (!d.temRenda) {
                v.setTextViewText(R.id.today_value, "–");
                v.setTextViewText(R.id.today_sub, "Cadastre as receitas do mês");
            } else {
                v.setTextViewText(R.id.today_value, WidgetStore.money(Math.max(0, d.resta), d.hide));
                v.setTextColor(R.id.today_value, d.resta < 0 ? 0xFFFECACA : 0xFFFFFFFF);
                String sub = d.resta < 0
                        ? "Passou " + WidgetStore.money(-d.resta, d.hide) + " do limite de hoje"
                        : "Gasto hoje " + WidgetStore.money(d.gastoHoje, d.hide) + " de " + WidgetStore.money(d.porDia, d.hide);
                v.setTextViewText(R.id.today_sub, sub);
            }
            v.setOnClickPendingIntent(R.id.widget_root, Widgets.open(c, "financas://analise", 12));
            v.setOnClickPendingIntent(R.id.today_add, Widgets.open(c, "financas://despesa", 13));
            m.updateAppWidget(id, v);
        }
    }
}
