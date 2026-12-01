package com.lukkaja.companion

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.text.TextUtils
import android.view.Gravity
import android.widget.TextView

/** Shared non-scrolling version footer; Java callers retain the same static API. */
object CompanionVersionFooter {
    @JvmStatic
    fun label(): String =
        "PG Connect  •  Version ${BuildConfig.VERSION_NAME}  •  Build ${BuildConfig.VERSION_CODE}"

    @JvmStatic
    fun make(context: Context): TextView = TextView(context).apply {
        text = label()
        fontFeatureSettings = "kern"
        setTypeface(context.resources.getFont(R.font.kanit), Typeface.NORMAL)
        gravity = Gravity.CENTER
        setTextColor(Color.rgb(83, 116, 101))
        textSize = 11f
        maxLines = 1
        isSingleLine = true
        ellipsize = TextUtils.TruncateAt.END
        setPadding(12, 0, 12, 0)
        setBackgroundColor(0xFFF4F8F5.toInt())
    }
}
