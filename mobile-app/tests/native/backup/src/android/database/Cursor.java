package android.database;
public interface Cursor extends AutoCloseable { default boolean moveToNext(){return false;} default long getLong(int column){return Long.parseLong(getString(column));} boolean moveToFirst(); String getString(int column); void close(); }
