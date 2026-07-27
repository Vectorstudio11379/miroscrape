import { useState, useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useMutation } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Shield, Users, ArrowRight, Quote, ArrowLeft, Eye, EyeOff, AlertTriangle, UserPlus, CheckCircle } from "lucide-react";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import logoImage from "@assets/image_1772453223782.png";

const loginSchema = z.object({
  username: z.string().min(1, "Username is required"),
  password: z.string().min(1, "Password is required"),
});

const requestSchema = z.object({
  firstName: z.string().min(1, "First name is required"),
  lastName: z.string().min(1, "Last name is required"),
  email: z.string().email("Valid email is required"),
  phone: z.string().min(1, "Phone number is required"),
  username: z.string().min(3, "Username must be at least 3 characters"),
  password: z.string().min(6, "Password must be at least 6 characters"),
  confirmPassword: z.string().min(1, "Confirm your password"),
}).refine(d => d.password === d.confirmPassword, {
  message: "Passwords don't match",
  path: ["confirmPassword"],
});

type LoginForm = z.infer<typeof loginSchema>;
type RequestForm = z.infer<typeof requestSchema>;

type ViewState = "choose" | "admin_login" | "team_login" | "request" | "request_success";

export default function LoginPage() {
  const [view, setView] = useState<ViewState>("choose");
  const [showPassword, setShowPassword] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const [, setLocation] = useLocation();
  const { toast } = useToast();

  const loginForm = useForm<LoginForm>({
    resolver: zodResolver(loginSchema),
    defaultValues: { username: "", password: "" },
  });

  const requestForm = useForm<RequestForm>({
    resolver: zodResolver(requestSchema),
    defaultValues: { firstName: "", lastName: "", email: "", phone: "", username: "", password: "", confirmPassword: "" },
  });

  const loginMutation = useMutation({
    mutationFn: async (data: LoginForm) => {
      const res = await apiRequest("POST", "/api/auth/login", { ...data, username: data.username.toLowerCase(), role: view === "admin_login" ? "admin" : "team_member" });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/auth/user"] });
      setLocation("/");
    },
    onError: () => {
      toast({ title: "Login failed", description: "Invalid username or password.", variant: "destructive" });
    },
  });

  const requestMutation = useMutation({
    mutationFn: async (data: RequestForm) => {
      const { confirmPassword, ...payload } = data;
      const res = await apiRequest("POST", "/api/account-requests", { ...payload, username: payload.username.toLowerCase() });
      return res.json();
    },
    onSuccess: () => {
      setView("request_success");
    },
    onError: (err: Error) => {
      toast({ title: "Request failed", description: err.message, variant: "destructive" });
    },
  });

  const handlePasswordKeyEvent = (e: React.KeyboardEvent) => {
    if (e.getModifierState) {
      setCapsLockOn(e.getModifierState("CapsLock"));
    }
  };

  useEffect(() => {
    const handleGlobalKey = (e: KeyboardEvent) => {
      if (e.getModifierState) {
        setCapsLockOn(e.getModifierState("CapsLock"));
      }
    };
    window.addEventListener("keyup", handleGlobalKey);
    return () => window.removeEventListener("keyup", handleGlobalKey);
  }, []);

  const goBack = () => {
    setView("choose");
    loginForm.reset();
    requestForm.reset();
    setShowPassword(false);
    setCapsLockOn(false);
  };

  const renderRightPanel = () => {
    if (view === "choose") {
      return (
        <div className="space-y-6">
          <div className="text-center mb-8">
            <h2 className="text-2xl font-bold" data-testid="text-signin-title">Sign in to MIROSCRAPE</h2>
            <p className="text-muted-foreground mt-1" data-testid="text-signin-subtitle">Choose your login type to continue</p>
          </div>

          <button
            onClick={() => setView("admin_login")}
            className="w-full flex items-center gap-4 p-5 rounded-md border border-border bg-card hover-elevate active-elevate-2 cursor-pointer text-left"
            data-testid="button-admin-login"
          >
            <div className="w-10 h-10 rounded-md bg-primary/10 flex items-center justify-center flex-shrink-0">
              <Shield className="w-5 h-5 text-primary" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="font-semibold">Admin Login</div>
              <div className="text-sm text-muted-foreground">Full access to all sections, tables, and settings</div>
            </div>
            <ArrowRight className="w-5 h-5 text-muted-foreground flex-shrink-0" />
          </button>

          <button
            onClick={() => setView("team_login")}
            className="w-full flex items-center gap-4 p-5 rounded-md border border-border bg-card hover-elevate active-elevate-2 cursor-pointer text-left"
            data-testid="button-team-login"
          >
            <div className="w-10 h-10 rounded-md bg-primary/10 flex items-center justify-center flex-shrink-0">
              <Users className="w-5 h-5 text-primary" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="font-semibold">Team Member Login</div>
              <div className="text-sm text-muted-foreground">Access assigned sections and tables</div>
            </div>
            <ArrowRight className="w-5 h-5 text-muted-foreground flex-shrink-0" />
          </button>

          <button
            onClick={() => setView("request")}
            className="w-full flex items-center gap-4 p-5 rounded-md border border-border bg-card hover-elevate active-elevate-2 cursor-pointer text-left"
            data-testid="button-request-account"
          >
            <div className="w-10 h-10 rounded-md bg-primary/10 flex items-center justify-center flex-shrink-0">
              <UserPlus className="w-5 h-5 text-primary" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="font-semibold">Request Account</div>
              <div className="text-sm text-muted-foreground">Submit a request for admin approval</div>
            </div>
            <ArrowRight className="w-5 h-5 text-muted-foreground flex-shrink-0" />
          </button>
        </div>
      );
    }

    if (view === "admin_login" || view === "team_login") {
      return (
        <div className="space-y-6">
          <button onClick={goBack} className="flex items-center gap-2 text-sm text-muted-foreground hover-elevate active-elevate-2 rounded-md px-2 py-1 cursor-pointer" data-testid="button-back">
            <ArrowLeft className="w-4 h-4" /> Back
          </button>

          <div>
            <h2 className="text-2xl font-bold" data-testid="text-login-form-title">
              {view === "admin_login" ? "Admin Login" : "Team Member Login"}
            </h2>
            <p className="text-muted-foreground mt-1">Enter your credentials to continue</p>
          </div>

          <Form {...loginForm}>
            <form onSubmit={loginForm.handleSubmit((d) => loginMutation.mutate(d))} className="space-y-4">
              <FormField control={loginForm.control} name="username" render={({ field }) => (
                <FormItem>
                  <FormLabel>Username</FormLabel>
                  <FormControl><Input placeholder="Enter your username" {...field} data-testid="input-username" /></FormControl>
                  <FormMessage />
                </FormItem>
              )} />
              <FormField control={loginForm.control} name="password" render={({ field }) => (
                <FormItem>
                  <FormLabel>Password</FormLabel>
                  <FormControl>
                    <div className="relative">
                      <Input
                        type={showPassword ? "text" : "password"}
                        placeholder="Enter your password"
                        {...field}
                        onKeyDown={handlePasswordKeyEvent}
                        onKeyUp={handlePasswordKeyEvent}
                        className="pr-10"
                        data-testid="input-password"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
                        tabIndex={-1}
                        data-testid="button-toggle-password"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </FormControl>
                  {capsLockOn && (
                    <div className="flex items-center gap-1.5 text-xs text-amber-500 mt-1" data-testid="text-capslock-warning">
                      <AlertTriangle className="w-3.5 h-3.5" /> Caps Lock is on
                    </div>
                  )}
                  <FormMessage />
                </FormItem>
              )} />
              <Button type="submit" className="w-full" disabled={loginMutation.isPending} data-testid="button-submit-login">
                {loginMutation.isPending ? "Signing in..." : "Sign In"}
              </Button>
            </form>
          </Form>
        </div>
      );
    }

    if (view === "request_success") {
      return (
        <div className="space-y-6 text-center">
          <div className="w-16 h-16 rounded-full bg-green-500/10 flex items-center justify-center mx-auto">
            <CheckCircle className="w-8 h-8 text-green-500" />
          </div>
          <div>
            <h2 className="text-2xl font-bold" data-testid="text-request-success-title">Request Submitted</h2>
            <p className="text-muted-foreground mt-2">Your account request has been submitted. An admin will review it shortly.</p>
          </div>
          <Button onClick={goBack} variant="outline" data-testid="button-back-to-login">
            Back to Login
          </Button>
        </div>
      );
    }

    return (
      <div className="space-y-6">
        <button onClick={goBack} className="flex items-center gap-2 text-sm text-muted-foreground hover-elevate active-elevate-2 rounded-md px-2 py-1 cursor-pointer" data-testid="button-back">
          <ArrowLeft className="w-4 h-4" /> Back
        </button>

        <div>
          <h2 className="text-2xl font-bold" data-testid="text-request-form-title">Request an Account</h2>
          <p className="text-muted-foreground mt-1">Fill in your information to request access</p>
        </div>

        <Form {...requestForm}>
          <form onSubmit={requestForm.handleSubmit((d) => requestMutation.mutate(d))} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <FormField control={requestForm.control} name="firstName" render={({ field }) => (
                <FormItem>
                  <FormLabel>First Name</FormLabel>
                  <FormControl><Input placeholder="John" {...field} data-testid="input-first-name" /></FormControl>
                  <FormMessage />
                </FormItem>
              )} />
              <FormField control={requestForm.control} name="lastName" render={({ field }) => (
                <FormItem>
                  <FormLabel>Last Name</FormLabel>
                  <FormControl><Input placeholder="Doe" {...field} data-testid="input-last-name" /></FormControl>
                  <FormMessage />
                </FormItem>
              )} />
            </div>
            <FormField control={requestForm.control} name="email" render={({ field }) => (
              <FormItem>
                <FormLabel>Email</FormLabel>
                <FormControl><Input type="email" placeholder="john@example.com" {...field} data-testid="input-email" /></FormControl>
                <FormMessage />
              </FormItem>
            )} />
            <FormField control={requestForm.control} name="phone" render={({ field }) => (
              <FormItem>
                <FormLabel>Phone</FormLabel>
                <FormControl><Input placeholder="(555) 123-4567" {...field} data-testid="input-phone" /></FormControl>
                <FormMessage />
              </FormItem>
            )} />
            <div className="border-t border-border pt-3 mt-3">
              <p className="text-sm font-medium mb-3">Choose your login credentials</p>
              <div className="space-y-3">
                <FormField control={requestForm.control} name="username" render={({ field }) => (
                  <FormItem>
                    <FormLabel>Username</FormLabel>
                    <FormControl><Input placeholder="Choose a username" {...field} data-testid="input-req-username" /></FormControl>
                    <FormMessage />
                  </FormItem>
                )} />
                <FormField control={requestForm.control} name="password" render={({ field }) => (
                  <FormItem>
                    <FormLabel>Password</FormLabel>
                    <FormControl><Input type="password" placeholder="At least 6 characters" {...field} data-testid="input-req-password" /></FormControl>
                    <FormMessage />
                  </FormItem>
                )} />
                <FormField control={requestForm.control} name="confirmPassword" render={({ field }) => (
                  <FormItem>
                    <FormLabel>Confirm Password</FormLabel>
                    <FormControl><Input type="password" placeholder="Re-enter your password" {...field} data-testid="input-req-confirm-password" /></FormControl>
                    <FormMessage />
                  </FormItem>
                )} />
              </div>
            </div>
            <Button type="submit" className="w-full" disabled={requestMutation.isPending} data-testid="button-submit-request">
              {requestMutation.isPending ? "Submitting..." : "Request Account"}
            </Button>
          </form>
        </Form>
      </div>
    );
  };

  return (
    <div className="min-h-screen flex" data-testid="login-page">
      <div className="flex-1 flex flex-col items-center justify-center p-8 bg-black">
        <div className="max-w-md w-full flex flex-col items-center text-center gap-8">
          <img src={logoImage} alt="Mirola Enterprises" className="w-48 h-auto" data-testid="img-logo" />
          <div>
            <h1 className="text-3xl font-bold tracking-wider" data-testid="text-app-title">MIROSCRAPE</h1>
            <p className="text-muted-foreground mt-2" data-testid="text-subtitle">The ULTIMATE Lead Scraper</p>
          </div>
          <div className="flex items-center gap-3 bg-card rounded-md px-5 py-3 border border-border">
            <Quote className="w-5 h-5 text-primary flex-shrink-0" />
            <span className="text-sm italic text-muted-foreground" data-testid="text-quote">"Be so good they can't ignore you."</span>
          </div>
        </div>
      </div>

      <div className="flex-1 flex items-center justify-center p-8 overflow-auto">
        <div className="max-w-md w-full">
          {renderRightPanel()}
        </div>
      </div>
    </div>
  );
}
